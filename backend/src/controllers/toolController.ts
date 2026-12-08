import { notifyDataChanged } from '../config/socket';
import { Request, Response, NextFunction } from 'express';
import { canPublishCategory, listCategories } from '../models/Category';
import { ITool, Tool } from '../models/Tool';
import { Loan } from '../models/Loan';
import { User } from '../models/User';
import { ApiResponse } from '../views/apiResponse';
import { isObjectIdOrHexString } from 'mongoose';
import { Incident } from '../models/Incident';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';

function publicTool(tool: ITool, viewer?: string) {
  const data = tool.toJSON();
  delete data.moderatedAt;
  const owner = tool.populated('propietarioId') ?? tool.propietarioId;
  if (String(owner) === viewer) return data;
  return { ...data, ubicacion: { ...data.ubicacion, coordinates: tool.ubicacion.coordinates.map((value: number) => Math.round(value * 100) / 100) } };
}

export const getTools = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { categoria, busqueda, page = 1, limit = 12 } = req.query;

    const filter: any = { activa: true };

    if (categoria && categoria !== 'todas') {
      filter.categoria = categoria;
    }

    if (busqueda && typeof busqueda === 'string' && busqueda.trim().length > 0) {
      filter.$text = { $search: busqueda.trim() };
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [tools, total] = await Promise.all([
      Tool.find(filter)
        .populate('propietarioId', 'nombre reputacionPromedio direccionZona')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Tool.countDocuments(filter)
    ]);

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const booked = await Loan.distinct('herramientaId', {
      herramientaId: { $in: tools.map(tool => tool._id) },
      $or: [{ estado: 'en_curso' }, { estado: 'aprobado', fechaInicio: { $lte: today }, fechaFin: { $gte: today } }]
    });
    const busy = new Set(booked.map(String));

    ApiResponse.success({
      res,
      data: tools.map(tool => ({ ...publicTool(tool, (req as AuthenticatedRequest).user?.id), reservadaHoy: busy.has(tool.id) })),
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / Number(limit))
      }
    });
  } catch (error) {
    next(error);
  }
};

export const getNearbyTools = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const distance = Number(req.query.maxDistanceKm ?? 10);
    const { categoria, disponibilidad, sector } = req.query;
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180 ||
        !Number.isFinite(distance) || distance < 1 || distance > 30) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Ubicación o distancia inválida' });
    }

    const hasSector = typeof sector === 'string' && sector.trim().length > 0;
    const baseFilter: Record<string, unknown> = { activa: true };
    if (typeof categoria === 'string' && categoria !== 'todas') baseFilter.categoria = categoria;

    const geoFilter: Record<string, unknown> = {
      ...baseFilter,
      ubicacion: { $near: { $geometry: { type: 'Point', coordinates: [lng, lat] }, $maxDistance: distance * 1000 + 1600 } }
    };

    let tools = await Tool.find(geoFilter).populate('propietarioId', 'nombre reputacionPromedio').limit(150);

    let textIds = new Set<string>();
    if (hasSector) {
      const normalized = (sector as string)
        .trim()
        .slice(0, 80)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
        .replace(/[a]/gi, '[aá]')
        .replace(/[e]/gi, '[eé]')
        .replace(/[i]/gi, '[ií]')
        .replace(/[o]/gi, '[oó]')
        .replace(/[u]/gi, '[uúü]')
        .replace(/[n]/gi, '[nñ]');
      const textTools = await Tool.find({
        ...baseFilter,
        direccionZona: new RegExp(normalized, 'i')
      }).populate('propietarioId', 'nombre reputacionPromedio').limit(150);

      textIds = new Set(textTools.map(t => t.id));
      const seen = new Set<string>();
      const merged: typeof tools = [];
      for (const item of [...textTools, ...tools]) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
      tools = merged;
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const booked = await Loan.distinct('herramientaId', {
      herramientaId: { $in: tools.map(tool => tool._id) },
      $or: [{ estado: 'en_curso' }, { estado: 'aprobado', fechaInicio: { $lte: today }, fechaFin: { $gte: today } }]
    });
    const busy = new Set(booked.map(String));
    const radians = (value: number) => value * Math.PI / 180;

    const result = tools.map(tool => {
      const data = publicTool(tool);
      const [toolLng, toolLat] = data.ubicacion.coordinates;
      const a = Math.sin(radians(toolLat - lat) / 2) ** 2 +
        Math.cos(radians(lat)) * Math.cos(radians(toolLat)) * Math.sin(radians(toolLng - lng) / 2) ** 2;
      const distanceKm = 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
      return { ...data, distanceKm, reservadaHoy: busy.has(tool.id) };
    }).filter(tool => (textIds.has(String(tool._id)) || tool.distanceKm <= distance) &&
      (disponibilidad === 'available' ? !tool.reservadaHoy : disponibilidad === 'busy' ? tool.reservadaHoy : true))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .map(tool => ({ ...tool, distanceKm: Math.round(tool.distanceKm * 10) / 10 }));
    ApiResponse.success({ res, data: result });
  } catch (error) { next(error); }
};

export const getToolCategories = async (_req: Request, res: Response, next: NextFunction) => {
  try { ApiResponse.success({ res, data: await listCategories() }); } catch (error) { next(error); }
};

export const getOwnTools = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const tools = await Tool.find({ propietarioId: req.user!.id }).sort({ createdAt: -1 });
    ApiResponse.success({ res, data: tools });
  } catch (error) { next(error); }
};

export const reportTool = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = req.params.id;
    const detail = typeof req.body?.detail === 'string' ? req.body.detail.trim() : '';
    if (typeof id !== 'string' || !isObjectIdOrHexString(id) || !detail || detail.length > 1000) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'Indica el motivo del reporte' });
    }
    if (!await Tool.exists({ _id: id, activa: true, propietarioId: { $ne: req.user!.id } })) {
      return void ApiResponse.error({ res, statusCode: 404, message: 'Publicación no disponible para reportar' });
    }
    try {
      await Incident.create({ toolId: id, authorId: req.user!.id, kind: 'publication', detail });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      return void ApiResponse.error({ res, statusCode: 409, message: 'Ya reportaste esta publicación y el reporte sigue abierto' });
    }
    notifyDataChanged('admin-operations', { admins: true });
    ApiResponse.created({ res, message: 'Reporte enviado a administración' });
  } catch (error) { next(error); }
};

export const getToolById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const tool = await Tool.findById(id).populate('propietarioId', 'nombre reputacionPromedio direccionZona telefono email');

    if (!tool) {
      ApiResponse.error({ res, statusCode: 404, message: 'Herramienta no encontrada' });
      return;
    }

    ApiResponse.success({ res, data: publicTool(tool, (req as AuthenticatedRequest).user?.id) });
  } catch (error) {
    next(error);
  }
};

export const getToolAvailability = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;

    // Obtenemos los préstamos confirmados o en curso a partir de hoy
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const busyLoans = await Loan.find({
      herramientaId: id,
      $or: [{ estado: 'en_curso' }, { estado: 'aprobado', fechaFin: { $gte: today } }]
    }).select('fechaInicio fechaFin estado');

    const blockedRanges = busyLoans.map(loan => ({
      inicio: loan.fechaInicio,
      fin: loan.estado === 'en_curso' && loan.fechaFin < today ? null : loan.fechaFin,
      estado: loan.estado
    }));

    ApiResponse.success({
      res,
      data: {
        herramientaId: id,
        fechasOcupadas: blockedRanges
      }
    });
  } catch (error) {
    next(error);
  }
};

export const createTool = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const {
      nombre,
      descripcion,
      categoria,
      estadoFisico,
      imagenes,
      latitud,
      longitud,
      direccionZona,
      maxDiasPrestamo
    } = req.body;

    if (!nombre || !descripcion || !categoria || latitud === undefined || longitud === undefined || !direccionZona) {
      ApiResponse.error({
        res,
        statusCode: 400,
        message: 'Faltan campos obligatorios para registrar la herramienta'
      });
      return;
    }

    // Validación numérica de coordenadas
    const numLat = Number(latitud);
    const numLng = Number(longitud);
    if (isNaN(numLat) || isNaN(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
      ApiResponse.error({
        res,
        statusCode: 400,
        message: 'Las coordenadas geográficas deben ser números válidos (-90 a 90 lat, -180 a 180 lng)'
      });
      return;
    }

    // Validación numérica de días de préstamo (solo números enteros del 1 al 30)
    const diasVal = maxDiasPrestamo !== undefined ? Number(maxDiasPrestamo) : 7;
    if (isNaN(diasVal) || diasVal < 1 || diasVal > 30 || !Number.isInteger(diasVal)) {
      ApiResponse.error({
        res,
        statusCode: 400,
        message: 'El máximo de días de préstamo debe ser un número entero entre 1 y 30'
      });
      return;
    }

    const userId = req.user?.id;
    const user = await User.findById(userId);
    if (!user) {
      ApiResponse.error({ res, statusCode: 404, message: 'Usuario no encontrado' });
      return;
    }

    const isAdmin = user.rol === 'admin';

    // Regla de Negocio: Suscripción activa ($5/mes) y límite de herramientas (5 base + $0.50 c/u extra)
    if (!isAdmin) {
      const now = new Date();
      // Si la fecha de fin de suscripción expiró
      if (user.estadoSuscripcion === 'activa' && user.fechaFinSuscripcion && user.fechaFinSuscripcion < now) {
        user.estadoSuscripcion = 'vencida';
        await user.save();
      }

      if (user.estadoSuscripcion !== 'activa') {
        ApiResponse.error({
          res,
          statusCode: 403,
          message: 'Se requiere una suscripción mensual activa ($5/mes) para publicar herramientas. Envía tu comprobante de pago para activar tu cuenta.'
        });
        return;
      }

      const herramientasPublicadas = await Tool.countDocuments({
        propietarioId: user._id,
        activa: true
      });

      const limiteTotal = (user.limiteHerramientasBase || 5) + (user.herramientasExtras || 0);

      if (herramientasPublicadas >= limiteTotal) {
        ApiResponse.error({
          res,
          statusCode: 403,
          message: `Has alcanzado el límite de ${limiteTotal} herramientas de tu plan (5 base + ${user.herramientasExtras || 0} extras). Puedes publicar más herramientas por solo $0.50 cada una adquiriendo cupos extras.`
        });
        return;
      }
    }

    if (!await canPublishCategory(categoria)) {
      return void ApiResponse.error({ res, statusCode: 400, message: 'La categoría no está disponible para publicar' });
    }
    const tool = await Tool.create({
      propietarioId: req.user?.id,
      nombre,
      descripcion,
      categoria,
      estadoFisico: estadoFisico || 'bueno',
      imagenes: Array.isArray(imagenes) ? imagenes : [],
      ubicacion: {
        type: 'Point',
        // [longitud, latitud]
        coordinates: [Number(longitud), Number(latitud)]
      },
      direccionZona,
      maxDiasPrestamo: Number(maxDiasPrestamo) || 7
    });

    notifyDataChanged('tools');
    notifyDataChanged('subscription', { users: [String(tool.propietarioId)] });

    ApiResponse.created({
      res,
      message: 'Herramienta publicada exitosamente',
      data: publicTool(tool, req.user?.id)
    });
  } catch (error) {
    next(error);
  }
};

export const updateTool = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const tool = await Tool.findById(id).select('+moderatedAt');

    if (!tool) {
      ApiResponse.error({ res, statusCode: 404, message: 'Herramienta no encontrada' });
      return;
    }

    // Verificar propiedad o rol admin
    if (tool.propietarioId.toString() !== req.user?.id && req.user?.rol !== 'admin') {
      ApiResponse.error({ res, statusCode: 403, message: 'No tienes permiso para modificar esta herramienta' });
      return;
    }

    const {
      nombre,
      descripcion,
      categoria,
      estadoFisico,
      imagenes,
      latitud,
      longitud,
      direccionZona,
      maxDiasPrestamo,
      activa
    } = req.body;

    if (nombre) tool.nombre = nombre;
    if (descripcion) tool.descripcion = descripcion;
    if (categoria && categoria !== tool.categoria) {
      if (!await canPublishCategory(categoria)) {
        return void ApiResponse.error({ res, statusCode: 400, message: 'La categoría no está disponible para publicar' });
      }
      tool.categoria = categoria;
    }
    if (estadoFisico) tool.estadoFisico = estadoFisico;
    if (imagenes) tool.imagenes = imagenes;
    if (direccionZona) tool.direccionZona = direccionZona;
    if (maxDiasPrestamo !== undefined) {
      const diasVal = Number(maxDiasPrestamo);
      if (isNaN(diasVal) || diasVal < 1 || diasVal > 30 || !Number.isInteger(diasVal)) {
        ApiResponse.error({
          res,
          statusCode: 400,
          message: 'El máximo de días de préstamo debe ser un número entero entre 1 y 30'
        });
        return;
      }
      tool.maxDiasPrestamo = diasVal;
    }
    if (activa === true && tool.moderatedAt && req.user?.rol !== 'admin') {
      return void ApiResponse.error({ res, statusCode: 403, message: 'La publicación está moderada por administración' });
    }
    if (activa !== undefined) tool.activa = activa;

    if (latitud !== undefined && longitud !== undefined) {
      const numLat = Number(latitud);
      const numLng = Number(longitud);
      if (isNaN(numLat) || isNaN(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
        ApiResponse.error({
          res,
          statusCode: 400,
          message: 'Las coordenadas geográficas deben ser números válidos'
        });
        return;
      }
      tool.ubicacion = {
        type: 'Point',
        coordinates: [numLng, numLat]
      };
    }

    await tool.save();
    notifyDataChanged('tools');
    notifyDataChanged('subscription', { users: [String(tool.propietarioId)] });

    ApiResponse.success({
      res,
      message: 'Herramienta actualizada con éxito',
      data: publicTool(tool, req.user?.id)
    });
  } catch (error) {
    next(error);
  }
};

export const deleteTool = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const tool = await Tool.findById(id).select('+moderatedAt');

    if (!tool) {
      ApiResponse.error({ res, statusCode: 404, message: 'Herramienta no encontrada' });
      return;
    }

    if (tool.propietarioId.toString() !== req.user?.id && req.user?.rol !== 'admin') {
      ApiResponse.error({ res, statusCode: 403, message: 'No tienes permiso para eliminar esta herramienta' });
      return;
    }

    // Baja lógica
    tool.activa = false;
    await tool.save();
    notifyDataChanged('tools');
    notifyDataChanged('subscription', { users: [String(tool.propietarioId)] });

    ApiResponse.success({
      res,
      message: 'Herramienta dada de baja exitosamente'
    });
  } catch (error) {
    next(error);
  }
};


const target = process.env.TOOLLIBRARY_API_TARGET || 'http://127.0.0.1:5000';

module.exports = {
  '/api/**': { target },
  '/socket.io/**': { target, ws: true }
};

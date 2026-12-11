function isAdmin(user) { return Boolean(user && user.role === 'admin') }
function requireAdmin(user) {
  if (!isAdmin(user)) throw new Error('Forbidden')
  return true
}
module.exports = { isAdmin, requireAdmin }

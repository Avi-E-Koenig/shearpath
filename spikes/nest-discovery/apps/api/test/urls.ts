// The superuser seeds across workspaces; the app itself connects as shearpath_app.
export const adminUrl =
  process.env.ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5418/shearpath_test';

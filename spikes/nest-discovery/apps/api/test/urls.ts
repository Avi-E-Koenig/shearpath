// The superuser seeds across workspaces; the app itself connects as shearpath_app.
// test/env.ts sets it before any test file loads.
export const adminUrl = process.env.ADMIN_DATABASE_URL as string;

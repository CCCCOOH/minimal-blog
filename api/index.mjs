import { handleRequest } from '../lib/app.mjs';

export default async function handler(req, res) {
  return handleRequest(req, res);
}

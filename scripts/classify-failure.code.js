// n8n HTTP Request v4.2 retains the transport reason object on its error output.
// Never infer safety from timeout/reset messages, HTTP 5xx, or arbitrary strings.
const safeCodes = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);
const codes = [];
function inspect(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return;
  if (typeof value.code === 'string') codes.push(value.code);
  for (const key of ['cause', 'error', 'reason']) inspect(value[key], depth + 1);
}
inspect($json.error);
const code = codes.length && codes.every(c => safeCodes.has(c)) ? codes[0] : undefined;
const status = $json.statusCode;
const outcome = code ? 'safe_before_send' :
  [400,401,403,404,405,422].includes(status) ? 'rejected' : 'uncertain';
const reason = code ? 'Confirmed pre-send transport failure: ' + code :
  Number.isInteger(status) ? 'Gitea HTTP ' + status + '; ' + (outcome === 'rejected' ? 'check configuration or authorization' : 'issue may exist') :
  'Transport result uncertain (' + (codes[0] || 'unclassified') + '); inspect Gitea before retry';
return [{json:{outcome,reason}}];

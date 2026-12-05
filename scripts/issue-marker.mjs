// The integration appends the authoritative marker as the final nonempty line.
// A partner may put marker-looking text in details; that is not another request's marker.
export function issueMatchesRequest(issue,id) {
  return !issue.pull_request && typeof issue.body==='string' &&
    issue.body.trimEnd().split(/\r?\n/).at(-1)==='External-Request-ID: '+id;
}

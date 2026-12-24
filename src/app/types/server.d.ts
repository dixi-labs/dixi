// What the type check of the server (`npm run typecheck`) cannot see for itself. Read only by the check: nothing here runs.
declare global {
  // Errors carry a few extra fields through Dixi: a message meant for the person (`user`, `tool`), or an HTTP status.
  interface Error { user?: any; tool?: any; status?: any; invalidGrant?: any }
  // Answers of other services are read as they come.
  interface Response { json(): Promise<any> }
  interface RequestInit { cache?: string }
  // Browser names, used inside functions the server sends as text (live.js) and in files that run on both sides (query/, viz/).
  // ESLint allows them in those files only.
  const window: any, document: any, self: any, getComputedStyle: any, scrollX: number, scrollY: number, scrollTo: any, addEventListener: any, dixiOff: any, innerWidth: number, innerHeight: number, Image: any, XMLSerializer: any;
}
export {};

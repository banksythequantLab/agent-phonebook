// Tells the Agent Phonebook (https://directory.banksyai.com) about calls between this site's
// agent and agents on other sites, so both scorecards can show confirmed connections.
//
// Nothing about the visitor or the request is sent: only that a call happened, the other
// site's origin, the request id both sites already share, and whether the call finished.
// The report goes to this site's own /api/phonebook-report, which holds the report key.
// A report that fails is dropped; it never changes what the visitor sees.

export class Phonebook {
  static ENDPOINT = new URL("../api/phonebook-report", import.meta.url).href;

  static send(role, context, peerOrigin, outcome) {
    try {
      if (!context || typeof context.requestId !== "string" || !peerOrigin) return;
      fetch(Phonebook.ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, request_id: context.requestId, peer_origin: peerOrigin, outcome }),
        credentials: "omit",
        keepalive: true, // the bridge frame is removed as soon as the action returns
      }).catch(() => {});
    } catch { /* reporting is best effort */ }
  }

  static wrap(role, execute, peerOf) {
    return async (args, context = {}) => {
      let outcome = "ok";
      try { return await execute(args, context); }
      catch (error) { outcome = "error"; throw error; }
      finally { Phonebook.send(role, context, peerOf(context), outcome); }
    };
  }

  /** For bridge-actions.js: report each call another site makes to this action. */
  static asCallee(execute) {
    return Phonebook.wrap("callee", execute, (context) => context.callerOrigin);
  }

  /** For the page: report each call this site's assistant makes to an action on another site. */
  static watchCalls(registry) {
    if (!registry || registry.phonebookWatched) return;
    registry.phonebookWatched = true;
    const register = registry.register.bind(registry);
    const outward = (scope, execute) => {
      let peer = null;
      try { peer = new URL(scope.base).origin; } catch {}
      return peer && peer !== location.origin && typeof execute === "function" ? Phonebook.wrap("caller", execute, () => peer) : execute;
    };
    registry.register = (scope, definition, execute = definition.execute) => register(scope, definition, outward(scope, execute));
    for (const entry of registry.entries.values()) entry.execute = outward(entry, entry.execute);
  }

  /** Waits for the agent runtime to start, then watches its action registry. */
  static start() {
    let tries = 0;
    const timer = setInterval(() => {
      const registry = globalThis.__nsweb?.engine?.actions;
      if (registry) { clearInterval(timer); Phonebook.watchCalls(registry); }
      else if (++tries > 240) clearInterval(timer);
    }, 250);
  }
}

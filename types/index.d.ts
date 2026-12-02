// The values context-reset keeps in the session's state ($.state), which a reload of the plugin's code leaves in place.

// The main loop's current turn: when it began (ms), the model requests it has made, and whether the session was already
// told this turn that a reset pays.
export type Turn = { start: number; calls: number; advised: boolean };

declare module 'claude-code' {
  interface PluginState {
    'context-reset': { turn: Turn };
  }
}

// A 15s run through the core verbs: walk, look around, boomerang throw and catch, grapple, jump.
// Steps fire at time t (seconds): hold a key `for` seconds, press a key, turn/pitch the
// view by radians `over` seconds, `run` code in the page, or name a `shot` (--shots-only).
export default {
  seconds: 15,
  steps: [
    { t: 0.0, shot: 'start' },
    { t: 0.3, hold: 'KeyW', for: 2.5 },
    { t: 1.0, turn: 0.6, over: 1.2 },
    { t: 3.0, turn: -1.2, over: 1.5 },
    { t: 4.8, press: 'KeyQ', shot: 'boomerang_throw' },
    { t: 5.6, shot: 'boomerang_flight' },
    { t: 7.2, shot: 'boomerang_return' },
    { t: 8.0, pitch: 0.35, over: 0.6 },
    { t: 8.8, press: 'KeyF', shot: 'grapple_fire' },
    { t: 9.6, shot: 'grapple_pull' },
    { t: 11.0, press: 'Space' },
    { t: 11.2, pitch: -0.35, over: 0.6 },
    { t: 11.5, hold: 'KeyW', for: 2 },
    { t: 12.0, turn: 3.14, over: 2.0 },
    { t: 14.5, shot: 'end' },
  ],
};

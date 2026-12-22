// Concepts that are drawn by how they behave. The view draws them (packages/view/src/figures.ts); this is what they mean.

export type FigureState = 'calm' | 'busy' | 'failing';
export const FIGURE_STATES: FigureState[] = ['calm', 'busy', 'failing'];

export type FigureInfo = { about: string } & Record<FigureState, string>;

/** By name. Each is also a kind of the same name, except `pubsub` and `log`, which are what `topic` and `stream` draw. */
export const FIGURES: Record<string, FigureInfo> = {
  queue: {
    about: 'Holds work until a worker is free.',
    calm: 'The worker keeps up.',
    busy: 'Work arrives faster than it is done, so it waits.',
    failing: 'The worker stopped. The queue is full and new work is turned away.',
  },
  pubsub: {
    about: 'Copies every message to each subscriber.',
    calm: 'Every subscriber gets its own copy.',
    busy: 'One subscriber is slow. Its copies wait; the others are not held up.',
    failing: 'One subscriber is down. Its copies pile up until it returns.',
  },
  log: {
    about: 'Keeps messages in order. Each reader remembers its own place.',
    calm: 'Both readers are near the end.',
    busy: 'One reader has fallen behind the other.',
    failing: 'A reader fell so far behind that what it needs is deleted.',
  },
  cache: {
    about: 'Keeps answers close, so the store is asked less often.',
    calm: 'Nearly every answer comes from the cache.',
    busy: 'Some requests miss and go all the way to the store.',
    failing: 'The cache is empty. Every request lands on the store.',
  },
  replicas: {
    about: 'Copies one leader’s data to followers.',
    calm: 'The followers have everything the leader has.',
    busy: 'One follower lags. Reading from it gives old data.',
    failing: 'The leader is gone. A follower takes over.',
  },
  shards: {
    about: 'Splits data by key, so no one store holds it all.',
    calm: 'The keys are spread evenly.',
    busy: 'One popular key makes its shard hot.',
    failing: 'One shard is lost, and its keys with it. The rest still answer.',
  },
  balancer: {
    about: 'Spreads requests over equal copies.',
    calm: 'Each request goes to the next copy.',
    busy: 'All the copies are close to full.',
    failing: 'One copy is down. The others carry its share.',
  },
  gateway: {
    about: 'The one way in: checks each request and sends it to the right service.',
    calm: 'Requests are checked and routed.',
    busy: 'Some requests fail the check and are turned back.',
    failing: 'The gateway is down, so nothing behind it can be reached.',
  },
  cdn: {
    about: 'Serves copies from places near the user.',
    calm: 'Users are served nearby. The origin rests.',
    busy: 'New content: each place fetches it from the origin once.',
    failing: 'The origin is down. The nearby copies keep answering.',
  },
  socket: {
    about: 'A connection that stays open in both directions.',
    calm: 'Either side can speak at any time.',
    busy: 'Messages stream both ways at once.',
    failing: 'The line dropped. The client tries to connect again.',
  },
  breaker: {
    about: 'Stops calling a service that keeps failing.',
    calm: 'Closed: requests pass through.',
    busy: 'Still closed, but counting failures.',
    failing: 'Open: requests turn back at once and the service can recover.',
  },
  retry: {
    about: 'Tries again, waiting longer each time.',
    calm: 'The first try works.',
    busy: 'Two tries fail, the third works. Each wait is longer than the last.',
    failing: 'Every try failed, so the request is set aside.',
  },
  limiter: {
    about: 'Lets a request through only if there is a token for it.',
    calm: 'There are tokens to spare.',
    busy: 'Tokens go as fast as they arrive.',
    failing: 'No tokens left. Requests are turned away.',
  },
  fanout: {
    about: 'Splits one request into parts and joins the answers.',
    calm: 'The parts run side by side and finish together.',
    busy: 'The answer waits for the slowest part.',
    failing: 'One part is lost, so the answer never completes.',
  },
  pool: {
    about: 'A fixed number of workers or connections, used again and again.',
    calm: 'There is always a free one.',
    busy: 'Nearly all are taken.',
    failing: 'None is given back, so everyone waits.',
  },
  batch: {
    about: 'Collects items and sends them together.',
    calm: 'A full batch leaves as one.',
    busy: 'Batches fill and leave without a pause.',
    failing: 'One bad item sends the whole batch back.',
  },
  pipeline: {
    about: 'Passes work through stages, one after the other.',
    calm: 'Every stage keeps pace.',
    busy: 'The slowest stage sets the pace. Work piles up before it.',
    failing: 'One stage stopped. Everything after it runs dry.',
  },
  saga: {
    about: 'A change in several steps that can each be undone.',
    calm: 'Every step succeeds.',
    busy: 'A step is waiting. The ones before it already happened.',
    failing: 'A step failed. The earlier ones are undone in reverse.',
  },
  scheduler: {
    about: 'Starts work at set times.',
    calm: 'Each run ends well before the next.',
    busy: 'Runs take as long as the gap between them.',
    failing: 'A run was missed.',
  },
  scaler: {
    about: 'Adds copies as load rises and removes them as it falls.',
    calm: 'Little load, few copies.',
    busy: 'Load rises and copies are added.',
    failing: 'Every copy it may add is in use, and load still rises.',
  },
  lock: {
    about: 'Lets one holder in at a time.',
    calm: 'Free, or held for a moment.',
    busy: 'One holds it and the others wait their turn.',
    failing: 'The holder died. The others wait for the lock to expire.',
  },
  quorum: {
    about: 'A write counts once most nodes agree.',
    calm: 'All five agree.',
    busy: 'Two are slow. Three are enough.',
    failing: 'Only two answer. That is no majority, so nothing is written.',
  },
  dedupe: {
    about: 'Remembers what it has seen, so a repeat does nothing.',
    calm: 'Each request is new and passes.',
    busy: 'Repeats are dropped. The work happens once.',
    failing: 'It forgot what it saw, so repeats get through.',
  },
  rollout: {
    about: 'Moves traffic to a new version a little at a time.',
    calm: 'A small share tries the new version.',
    busy: 'It looks good, so half the traffic moves over.',
    failing: 'The new version fails. All traffic goes back to the old one.',
  },
};

/** Words whose kind is `queue` but which name a more specific concept. */
export const FIGURE_OF_WORD: Record<string, string> = { topic: 'pubsub', stream: 'log' };

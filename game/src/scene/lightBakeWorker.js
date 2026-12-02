// Bakes a room's bounce light off the main thread; lightBake.js is pure.
import { bakeRoom } from '../world/lightBake.js';

self.onmessage = ({ data: { id, input } }) => {
  const result = bakeRoom(input);
  self.postMessage({ id, result }, [result.day.buffer, result.gas.buffer]);
};

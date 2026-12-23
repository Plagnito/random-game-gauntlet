import { LevelDef } from '../game/types';
import { verifyLevel } from './verify';

self.onmessage = (e: MessageEvent<LevelDef>) => {
  self.postMessage(verifyLevel(e.data));
};

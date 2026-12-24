// The page's first script. Normally it just starts the game. With SIDEWAYS on, on a phone whose page is upright,
// it hands the game to a turned frame instead (src/sideways/screenMode.ts explains why).
import { hostsFrame, loadScreenMode } from './sideways/screenMode.ts';
import { isFramed, prepareFrame } from './sideways/framed.ts';

const framed = isFramed();
const touch =
  matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && matchMedia('(hover: none)').matches);
if (hostsFrame(loadScreenMode(), innerWidth, innerHeight, touch, framed)) {
  void import('./sideways/host.ts').then((m) => m.startHost());
} else {
  // Before the game asks for wallets or draws a link.
  prepareFrame();
  // No 3D in this browser: say how to turn it on, instead of starting a game that stops halfway (src/noWebGL.ts).
  if (canDraw3d()) void import('./main.ts');
  else void import('./noWebGL.ts').then((m) => m.showNoWebGL());
}

/** Whether this browser can make the WebGL 2 context the game draws with. */
function canDraw3d(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

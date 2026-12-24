// packages/obsidian-e2e/specs/drawnPixels.mjs
/**
 * Runs inside Obsidian: how many of the Scene canvas's pixels have a colour, which its notes and links do and
 * its background and corner box, both grey, do not. So an empty Scene counts 0, as does one with no canvas or
 * no frame. The browser clears a WebGL canvas once a frame is shown, so the pixels are read in a microtask of
 * a draw call: after the frame's last draw, before it is shown.
 *
 * With `where`, the answer is instead where those pixels are: one point of the window per 12 px square that has
 * some, for a pointer to go to (a note, or a link). With `grey` too, the points of what is lit but has no colour
 * instead: links are grey lines, which the colour test passes over.
 */
export const drawnPixels = async (where = false, grey = false) => {
  const MIN_CHROMA = 40;
  // Above the Scene's background and a Group's tinted ground.
  const MIN_LIT = 80;
  const canvas = [...document.querySelectorAll("canvas[data-engine]")].find((one) => one.checkVisibility() && one.clientWidth > 0);
  const gl = canvas?.getContext("webgl2");
  if (!gl) return where ? [] : 0;
  const draws = ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"];
  let restore = () => undefined;
  try {
    return await new Promise((done) => {
      let queued = false;
      const read = () => {
        const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
        const bound = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        const bytes = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bound);
        let coloured = 0;
        const spots = new Map();
        const box = canvas.getBoundingClientRect();
        const scale = width / box.width;
        for (let i = 0; i < bytes.length; i += 4) {
          const [red, green, blue] = [bytes[i], bytes[i + 1], bytes[i + 2]];
          const chromatic = Math.max(red, green, blue) - Math.min(red, green, blue) > MIN_CHROMA;
          if (grey ? chromatic || Math.min(red, green, blue) < MIN_LIT : !chromatic) continue;
          coloured += 1;
          if (!where) continue;
          // The rows of a WebGL frame run from the bottom up.
          const x = Math.round(box.left + ((i / 4) % width) / scale);
          const y = Math.round(box.top + (height - 1 - Math.floor(i / 4 / width)) / scale);
          spots.set(`${Math.floor(x / 12)},${Math.floor(y / 12)}`, { x, y });
        }
        done(where ? [...spots.values()] : coloured);
      };
      for (const name of draws) {
        const draw = gl[name];
        gl[name] = (...args) => {
          draw.apply(gl, args);
          if (!queued) queueMicrotask(read);
          queued = true;
        };
      }
      // The Scene draws on demand: a pointer over it, in its corner where no note is, asks for a frame.
      const { left, top } = canvas.getBoundingClientRect();
      const nudge = () => canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: left + 2, clientY: top + 2 }));
      nudge();
      const nudging = setInterval(nudge, 100);
      const giveUp = setTimeout(() => done(where ? [] : 0), 3_000);
      restore = () => {
        clearInterval(nudging);
        clearTimeout(giveUp);
        for (const name of draws) delete gl[name];
        canvas.dispatchEvent(new PointerEvent("pointerleave"));
      };
    });
  } finally {
    restore();
  }
};

// packages/obsidian-e2e/specs/drawnPixels.mjs
/**
 * Runs inside Obsidian: how many of the Scene canvas's pixels have a colour, which its notes and links do and
 * its background and corner box, both grey, do not. So an empty Scene counts 0, as does one with no canvas or
 * no frame. The browser clears a WebGL canvas once a frame is shown, so the pixels are read in a microtask of
 * a draw call: after the frame's last draw, before it is shown.
 */
export const drawnPixels = async () => {
  const MIN_CHROMA = 40;
  const canvas = [...document.querySelectorAll("canvas[data-engine]")].find((one) => one.checkVisibility() && one.clientWidth > 0);
  const gl = canvas?.getContext("webgl2");
  if (!gl) return 0;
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
        for (let i = 0; i < bytes.length; i += 4) {
          const [red, green, blue] = [bytes[i], bytes[i + 1], bytes[i + 2]];
          if (Math.max(red, green, blue) - Math.min(red, green, blue) > MIN_CHROMA) coloured += 1;
        }
        done(coloured);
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
      const giveUp = setTimeout(() => done(0), 3_000);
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

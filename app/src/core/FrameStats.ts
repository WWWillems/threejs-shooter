import type { WebGLRenderer } from 'three';

/** Opt-in, visible diagnostics. Render time is CPU submission, not GPU time. */
export const profiling = typeof location !== 'undefined' && new URLSearchParams(location.search).has('perf');
let simulationMs = 0;
export function recordSimulation(ms: number): void { simulationMs += ms; }

export class FrameStats {
  private readonly panel = document.createElement('pre');
  private start = performance.now();
  private frames = 0;
  private updateMs = 0;
  private renderMs = 0;
  private calls = 0;
  private triangles = 0;
  private intervals: number[] = [];
  constructor() {
    this.panel.setAttribute('aria-label', 'Frame performance');
    this.panel.style.cssText = 'position:fixed;left:12px;top:100px;z-index:10000;background:#000d;color:#fff;padding:10px;pointer-events:none;font:12px monospace';
    document.body.append(this.panel);
  }
  sample(delta: number, update: number, render: number, renderer: WebGLRenderer): void {
    this.frames++; this.updateMs += update; this.renderMs += render;
    this.calls += renderer.info.render.calls; this.triangles += renderer.info.render.triangles;
    this.intervals.push(delta * 1000);
    const elapsed = performance.now() - this.start;
    if (elapsed < 5000) return;
    this.intervals.sort((a,b) => a-b);
    this.panel.textContent = `${(this.frames * 1000 / elapsed).toFixed(1)} FPS (5s)\nFrame p95: ${this.intervals[Math.floor(this.frames * .95)].toFixed(1)} ms\nUpdate: ${(this.updateMs/this.frames).toFixed(2)} ms/frame\nRender CPU: ${(this.renderMs/this.frames).toFixed(2)} ms/frame\nSimulation: ${(simulationMs/elapsed*1000).toFixed(1)} ms/sec\nDraw calls: ${Math.round(this.calls/this.frames)}\nTriangles: ${Math.round(this.triangles/this.frames)}\nResolution: ${renderer.domElement.width} × ${renderer.domElement.height}`;
    this.frames = this.updateMs = this.renderMs = this.calls = this.triangles = simulationMs = 0;
    this.intervals = []; this.start = performance.now();
  }
}

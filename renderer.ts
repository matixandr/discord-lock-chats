/*
 * LockChats, a Vencord userplugin
 * Copyright (c) 2026 matixandr
 * SPDX-License-Identifier: MIT
 */

// All movement is calculated on the GPU. A frame only takes a single draw call, no matter how many dots there are

/** Per dot: area (x, y, width, height), random (4), target (x, y), reveal (delay, bend, kind) */
export const FLOATS_PER_DOT = 13;
const LAYOUT = [["area", 4], ["random", 4], ["target", 2], ["reveal", 3]] as const;

export const TRAVEL_DURATION = 0.65;
export const FADE_DURATION = 0.25;

export const enum DotKind {
    /** Drifts around, then becomes a part of the message */
    Normal,
    /** Only appears for the reveal, since letters need more dots than the drifting does */
    Extra,
    /** Drifts around, then fades out */
    Leftover
}

const VERTEX_SHADER = `#version 300 es
in vec4 area;
in vec4 random;
in vec2 target;
in vec3 reveal;

uniform vec2 size;
uniform float dotSize;
uniform float time;
uniform float revealTime;
uniform float shift;

out float alpha;

const float PI = 3.14159265;

void main() {
    // Dots stop drifting once the reveal reaches them
    float idleTime = revealTime < 0.0 ? time : min(time, revealTime + reveal.x);
    float age = idleTime / (0.9 + random.z * 1.5) + random.w;
    float life = floor(age);
    float progress = age - life;

    // Every dot respawns somewhere else once it has faded out
    vec2 spot = fract(random.xy + life * vec2(0.7548777, 0.5698403));
    vec2 drift = (fract(random.yz * 7.0 + life * 0.618034) - 0.5) * vec2(12.0, 8.0) * progress;
    vec2 position = area.xy + spot * area.zw + drift;
    alpha = sin(PI * progress) * (0.45 + 0.55 * random.x);

    if (revealTime >= 0.0) {
        float elapsed = time - revealTime - reveal.x;
        float travel = clamp(elapsed / ${TRAVEL_DURATION.toFixed(2)}, 0.0, 1.0);
        float eased = travel < 0.5 ? 4.0 * travel * travel * travel : 1.0 - pow(2.0 - 2.0 * travel, 3.0) / 2.0;

        if (reveal.z == ${DotKind.Leftover}.0) {
            alpha *= 1.0 - travel;
        } else {
            float curve = sin(PI * eased) * reveal.y;
            position = mix(position, target, eased) + vec2(curve, -0.6 * curve);
            alpha = mix(reveal.z == ${DotKind.Extra}.0 ? 0.0 : alpha, 1.0, eased);
            alpha *= 1.0 - clamp((elapsed - ${TRAVEL_DURATION.toFixed(2)}) / ${FADE_DURATION.toFixed(2)}, 0.0, 1.0);
        }
        position.y += shift;
    }

    gl_Position = vec4((position / size * 2.0 - 1.0) * vec2(1.0, -1.0), 0.0, 1.0);
    gl_PointSize = dotSize;
}`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
in float alpha;
uniform vec3 color;
out vec4 fragColor;

void main() {
    float opacity = alpha * smoothstep(0.6, 0.35, distance(gl_PointCoord, vec2(0.5)));
    fragColor = vec4(color * opacity, opacity);
}`;

export interface Frame {
    width: number;
    height: number;
    /** The part of the canvas to draw in, in CSS pixels */
    clip: { left: number; top: number; right: number; bottom: number; };
    /** In seconds */
    time: number;
    /** The time at which the reveal started, or -1 while the messages are hidden */
    revealTime: number;
    /** How far the messages have moved vertically since the dots were uploaded */
    shift: number;
}

/** Returns null if WebGL is not available */
export function createRenderer(canvas: HTMLCanvasElement, scale: number, color: number[]) {
    const gl = canvas.getContext("webgl2", { antialias: false, depth: false, powerPreference: "low-power" });
    if (!gl) return null;

    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    let offset = 0;
    for (const [name, components] of LAYOUT) {
        const location = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, components, gl.FLOAT, false, FLOATS_PER_DOT * 4, offset * 4);
        offset += components;
    }

    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const uniforms = {
        size: uniform("size"),
        time: uniform("time"),
        revealTime: uniform("revealTime"),
        shift: uniform("shift")
    };
    gl.uniform1f(uniform("dotSize"), Math.max(2, 2 * scale));
    gl.uniform3fv(uniform("color"), color);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.SCISSOR_TEST);

    let count = 0;

    return {
        upload(dots: Float32Array<ArrayBuffer>) {
            count = dots.length / FLOATS_PER_DOT;
            gl.bufferData(gl.ARRAY_BUFFER, dots, gl.DYNAMIC_DRAW);
        },

        draw({ width, height, clip, time, revealTime, shift }: Frame) {
            const pixelWidth = Math.round(width * scale);
            const pixelHeight = Math.round(height * scale);
            if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
                canvas.width = pixelWidth;
                canvas.height = pixelHeight;
            }

            gl.viewport(0, 0, pixelWidth, pixelHeight);
            gl.scissor(0, 0, pixelWidth, pixelHeight);
            gl.clear(gl.COLOR_BUFFER_BIT);
            if (!count) return;

            gl.scissor(
                clip.left * scale,
                pixelHeight - clip.bottom * scale,
                Math.max(0, (clip.right - clip.left) * scale),
                Math.max(0, (clip.bottom - clip.top) * scale)
            );
            gl.uniform2f(uniforms.size, width, height);
            gl.uniform1f(uniforms.time, time);
            gl.uniform1f(uniforms.revealTime, revealTime);
            gl.uniform1f(uniforms.shift, shift);
            gl.drawArrays(gl.POINTS, 0, count);
        },

        /** Browsers only allow a few contexts at once, so don't wait for the garbage collector */
        destroy() {
            gl.getExtension("WEBGL_lose_context")?.loseContext();
        }
    };
}

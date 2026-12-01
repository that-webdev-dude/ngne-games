import { test } from "node:test";
import assert from "node:assert/strict";
import { Frame, type Entity } from "@ngne/core";
import { botInput, cabinet, input, type Harness } from "./helpers/harness.ts";
import { Fx, Pose } from "../src/ecs/components.ts";
import { Atlas, SHEETS } from "../src/render/atlas.ts";
import { Painter } from "../src/render/painter.ts";
import { drawWorld } from "../src/render/world.ts";
import type { Sim } from "../src/sim/context.ts";

const ALPHAS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

/** Authored sprites at their real sizes; generated textures fall back to 1×1. */
const atlas = new Atlas();
for (const [name, sheet] of Object.entries(SHEETS))
    atlas.regions.set(
        name,
        Array.from({ length: sheet.frames }, () => ({ u: 0, v: 0, uw: 0, vh: 0, w: sheet.w, h: sheet.h })),
    );

/** Snapped corner of every world sprite drawn at `alpha`: each sprite is packed alone into a pixel-snapping Frame. */
function snapped(sim: Sim, alpha: number): string[] {
    const probe = new Frame();
    const corners: string[] = [];
    const painter = new Painter(atlas);
    painter.frame = {
        sprite(s: Parameters<Frame["sprite"]>[0]) {
            probe.reset();
            probe.sprite(s);
            corners.push(`${probe.data[0]},${probe.data[1]}`);
        },
    } as unknown as Frame;
    drawWorld(painter, sim, alpha, sim.area.index < 2);
    return corners;
}

/** Gameplay entities (not particles) whose previous and current poses differ. */
function moving(sim: Sim): Entity[] {
    const out: Entity[] = [];
    sim.q.poses.eachChunk((chunk) => {
        const pose = chunk.views.pose;
        for (let row = 0; row < chunk.count; row++) {
            const e = chunk.entityAt(row);
            if (sim.world.read(e, Fx, "kind") === undefined && (pose.px[row] !== pose.x[row] || pose.py[row] !== pose.y[row])) out.push(e);
        }
    });
    return out;
}

/** Starts a game and lets the bot fly until shots, enemies and bullets are on screen. */
async function midPlay(seed: string): Promise<Harness> {
    const h = await cabinet(seed);
    for (let i = 0; i < 40; i++) h.tick();
    h.tick(input([], ["Enter"]));
    for (let i = 0; i < 60 * 12; i++) h.tick(botInput(h, true));
    assert.equal(h.flow().mode, "play");
    assert.ok(moving(h.sim()).length > 10, "sprites are moving when play stops");
    return h;
}

/**
 * Particles keep animating through a stopped flow: tick until they have all expired, and for at
 * least half a second so the pause menu accepts input.
 */
function settle(h: Harness): void {
    for (let i = 0; i < 120 && (i < 30 || h.sim().q.fx.size > 0); i++) h.tick();
    assert.equal(h.sim().q.fx.size, 0, "particles expired");
}

function assertSteady(sim: Sim): void {
    const first = snapped(sim, 0);
    assert.ok(first.length > 10);
    for (const alpha of ALPHAS) assert.deepEqual(snapped(sim, alpha), first, `alpha ${alpha}`);
}

test("the paused frame gives the same snapped positions at every render alpha", async () => {
    const h = await midPlay("PAUSE-STEADY");
    h.tick(input([], ["KeyP"]));
    assert.equal(h.flow().mode, "paused");
    settle(h);
    assertSteady(h.sim());
});

test("resuming continues every sprite from where the paused frame showed it", async () => {
    const h = await midPlay("PAUSE-RESUME");
    h.tick(input([], ["KeyP"]));
    settle(h);
    const sim = h.sim();
    const shown = new Map<Entity, [number, number]>();
    sim.q.poses.eachChunk((chunk) => {
        const pose = chunk.views.pose;
        for (let row = 0; row < chunk.count; row++) shown.set(chunk.entityAt(row), [pose.x[row]!, pose.y[row]!]);
    });
    h.tick(input([], ["KeyP"]));
    assert.equal(h.flow().mode, "play");
    // The first play tick after the resume tick interpolates from the paused pose.
    h.tick();
    let compared = 0;
    for (const [e, [x, y]] of shown) {
        if (!sim.world.has(e)) continue;
        assert.deepEqual([sim.world.read(e, Pose, "px"), sim.world.read(e, Pose, "py")], [x, y]);
        compared++;
    }
    assert.ok(compared > 10);
    assert.ok(moving(sim).length > 10, "play moves sprites again");
});

test("name entry after a game over gives the same snapped positions at every render alpha", async () => {
    const h = await midPlay("ENTRY-STEADY");
    const sim = h.sim();
    const flow = h.flow();
    // Shortcut to a game over that ends in a record: the next tick steps play, then opens name entry.
    sim.run.score = 1000;
    flow.scores = [];
    flow.mode = "gameover";
    flow.t = 6;
    h.tick();
    assert.equal(flow.mode, "entry");
    settle(h);
    assertSteady(sim);
});

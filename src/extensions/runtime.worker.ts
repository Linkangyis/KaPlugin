import { newQuickJSWASMModuleFromVariant, newVariant, type QuickJSContext } from 'quickjs-emscripten-core';
import release from '@jitl/quickjs-wasmfile-release-sync';
import wasm from '@jitl/quickjs-wasmfile-release-sync/wasm?url';
import { queryProjection } from '../projection/plan';
import { validateToolArguments } from '../core/schema';
import type { Project, Vec3 } from '../core/types';
import { localToWorld, worldToLocal } from '../core/geometry';
import { materialSection, relativePose } from '../projection/section';
import { inspectSolidPair, sweepSolidPair } from '../manufacturing/solid-inspection';
import { boards } from '../projection/links';
import bootstrap from './sandbox.js?raw';

let vm: QuickJSContext;
let requestID = 0;
let readable: Project | undefined;
async function initialize(source: string) {
  const q = await newQuickJSWASMModuleFromVariant(newVariant(release, { wasmLocation: wasm }));
  vm = q.newContext();
  vm.runtime.setMemoryLimit(128 * 1024 * 1024);
  const report = vm.newFunction('__report', (arg) => {
    self.postMessage({ id: requestID, progress: vm.getString(arg) });
  });
  vm.setProp(vm.global, '__report', report);
  report.dispose();
  // Only the granted snapshot of this invocation is readable. No engine, DOM or transport is exposed.
  const query = vm.newFunction('__projectionQuery', (input) => {
    try {
      if (!readable) {
        throw Error('投影查询需要 project.read');
      }
      const { name, args } = JSON.parse(vm.getString(input));
      if (name.startsWith('kap_geometry_')) {
        const vector = (v: Vec3) => {
          if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) {
            throw Error('需要有限的三维坐标');
          }
          return v;
        };
        if (name === 'kap_geometry_local' || name === 'kap_geometry_world') {
          const part = readable.parts.find((p) => p.id === args.partId);
          if (!part) {
            throw Error('找不到板件');
          }
          return vm.newString(
            JSON.stringify({
              result: (name === 'kap_geometry_local' ? localToWorld : worldToLocal)(part, vector(args.point)),
            }),
          );
        }
        const { a, b } = boards(readable, args);
        const result =
          name === 'kap_geometry_section'
            ? materialSection(a, b, args.section)
            : name === 'kap_geometry_relative'
              ? relativePose(a, b)
              : name === 'kap_geometry_contact'
                ? inspectSolidPair(a, b)
                : name === 'kap_geometry_sweep'
                  ? sweepSolidPair(a, b, vector(args.offset))
                  : undefined;
        if (!result) {
          throw Error('未知几何查询');
        }
        return vm.newString(JSON.stringify({ result }));
      }
      if (
        !['kap_tab_detect', 'kap_projection_preview', 'kap_projection_list', 'kap_projection_check'].includes(
          name,
        )
      ) {
        throw Error('不允许的投影命令');
      }
      validateToolArguments(name, { ...args, projectId: readable.id });
      return vm.newString(JSON.stringify({ result: queryProjection(readable, name, args) }));
    } catch (e: any) {
      return vm.newString(JSON.stringify({ error: e.message, code: e.code }));
    }
  });
  vm.setProp(vm.global, '__projectionQuery', query);
  query.dispose();
  vm.unwrapResult(vm.evalCode(bootstrap, 'kap-sdk.js')).dispose();
  vm.unwrapResult(vm.evalCode(source, 'extension.js')).dispose();
}
self.onmessage = async ({ data }) => {
  requestID = data.id;
  try {
    if (data.type === 'start') {
      await initialize(data.code);
    }
    readable = JSON.parse(data.json).project;
    const fn = vm.getProp(vm.global, '__run');
    const arg = vm.newString(data.json);
    const pixels = data.pixels ? vm.newArrayBuffer(data.pixels) : undefined;
    const promise = vm.unwrapResult(vm.callFunction(fn, vm.undefined, arg, pixels ?? vm.undefined));
    pixels?.dispose();
    fn.dispose();
    arg.dispose();
    try {
      for (;;) {
        const state = vm.getPromiseState(promise);
        if (state.type === 'fulfilled') {
          const value = vm.getString(state.value);
          state.value.dispose();
          if (data.pixels) {
            const handle = vm.getProp(vm.global, '__printOutput');
            try {
              const output = vm.getArrayBuffer(handle);
              try {
                const bytes = output.value.slice();
                self.postMessage({ id: data.id, value, pixels: bytes.buffer }, { transfer: [bytes.buffer] });
              } finally {
                output.dispose();
              }
            } finally {
              handle.dispose();
              vm.setProp(vm.global, '__printOutput', vm.undefined);
            }
          } else {
            self.postMessage({ id: data.id, value });
          }
          break;
        }
        if (state.type === 'rejected') {
          const e = vm.dump(state.error);
          state.error.dispose();
          throw Error(e?.message ?? String(e));
        }
        if (!vm.runtime.hasPendingJob()) {
          throw Error('扩展 Promise 未关联任何待执行工作');
        }
        vm.unwrapResult(vm.runtime.executePendingJobs());
      }
    } finally {
      promise.dispose();
    }
  } catch (error) {
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    readable = undefined;
  }
};

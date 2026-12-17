import type { Plugin } from 'vite'
import type { Library } from '../src/engine/webgpu/library'
export function buildShaders(watch?: (path: string) => void): Library
export function packShaders(library: Library): string
export function wgslPlugin(): Plugin

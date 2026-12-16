// IIFE entry: exposes window.Scope and registers <scope-view>.
import * as Scope from './index.ts';
import { defineElement } from './element.ts';

defineElement();
(globalThis as unknown as { Scope: typeof Scope }).Scope = Scope;

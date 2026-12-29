/// <reference types="vite/client" />
import type { CursorFlowAPI } from '../shared/ipc';

declare global {
  interface Window {
    cursorflow: CursorFlowAPI;
  }
}

declare module '*?raw' {
  const content: string;
  export default content;
}

export {};

// web-push 4 is an ES module with named exports only. @types/web-push looks like
// CommonJS, so TypeScript would invent a default export that is undefined at run
// time; marking the module as an ES module makes `.default` a type error.
export {}

declare module 'web-push' {
  export const __esModule: true
}

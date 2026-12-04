export * from './types';
export { IR_JSON_SCHEMA, LAYER_REQUIRED_FIELDS } from './schema';
export { validateIr } from './validate';
export type { ValidationIssue } from './validate';
export { pageToIr } from './from-canvas';
export { irToPage } from './to-canvas';
export { emitCode, SUPPORTED_TARGETS } from './emit';

import {$resultType} from "./std-file";
export const Result = $resultType();
export type Result<T, E> = InstanceType<typeof Result<T, E>>;
export type Box<T> = T;
export function Ok(): Result<void, never>;
export function Ok<T>(value: T): Result<T, never>;
export function Ok<T>(value?: T) { return new Result<T | undefined, never>(value, null); }
export function Err<E>(error: E) { return new Result<never, E>(undefined, error); }
export function $err<T, E>(result: Result<T, E>): E | null { return result.error; }

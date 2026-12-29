// JS worker IDs are zero-based. Keep the non-zero, process-local Rust
// identity until the call site explicitly truncates it to a u32.
import {threadId} from "node:worker_threads";
const currentThread={
    id(){return {as_u64(){return {get(){return BigInt(Number(threadId))+1n;}};}};}
};
export const thread={current(){return currentThread;}};
export const std={thread};

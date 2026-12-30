import {$errorDebug, $resultType} from "./std-file";
declare namespace std.error { type Error = string; }
export const Result = $resultType();
export type Result<T, E> = InstanceType<typeof Result<T, E>>;
export type Box<T> = T;
export function Ok(): Result<void, never>;
export function Ok<T>(value: T): Result<T, never>;
export function Ok<T>(value?: T) { return new Result<T | undefined, never>(value, null); }
export function Err<E>(error: E) { return new Result<never, E>(undefined, error); }
export function $residual<T,E>(result:Result<T,E>){
    return new Result<never,E>(undefined,result.error,result.debug);
}
export function $err<T, E>(result: Result<T, E>): E | null { return result.error; }

// Termination for main -> Result uses Debug. User-facing eprintln!("{}", e)
// still sees the original Display string, including its platform error code.
export async function $main(entry:()=>Result<void,string>|Promise<Result<void,string>>){
    let reason:string;
    try{
        const result=await entry();
        if(!(result instanceof Result))throw TypeError("expected Result");
        if(result.error===null)return;
        reason=result.debug??$errorDebug(result.error);
    }catch(residual){
        if(typeof residual!=="string")throw residual;
        reason=residual;
    }
    console.error("Error: "+reason);
    globalThis.process.exit(1);
}

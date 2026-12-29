// Keep a typed cell for each Rust fn field. Both paths have the exact
// late-bound signature. Branching before calling lets Bun specialize the
// default failure and the installed provider independently.
export function pointerClass(n:number,input:string,output:string,args:string){
  const signature="<$tcx>(self:TyCtxt<$tcx>"+(input?", "+input:"")+")";
  return `export class F${n}<F extends ${signature} => ${output}> {
    private target?: F
    constructor(private fallback: NoInfer<F>, copy?: F${n}<F>) {
        this.target = copy?.target
    }
    set(f: F) { this.target = f }
    invoke${signature}: ${output} {
        return this.target ? this.target(self${args}) : this.fallback(self${args})
    }
}`;
}

// Per-compilation dependency stack. Providers keep concretely typed results
// in their own slots so Bun AOT need not merge HIR, MIR and string values.
export class QueryStack {
  private readonly active:string[]=[];
  private failed=false;
  private error:unknown;
  abort(error:unknown):never {
    // Expansion mutates the input. Don't retry on a partially modified crate.
    this.failed=true;
    this.error=error;
    throw error;
  }
  enter(name:string){
    if(this.failed)throw this.error;
    const i=this.active.indexOf(name);
    if(i>=0){
      const chain=this.active.slice(i);
      chain.push(name);
      throw Error("cycle detected in query: "+chain.join(" -> "));
    }
    this.active.push(name);
  }
  leave(){this.active.pop();}
}

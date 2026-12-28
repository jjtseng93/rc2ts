// A const-initialized thread_local! slot belongs to one Bun worker.
// Rust callbacks are synchronous. This does not send JS references across workers.
class Cell<T>{
  private current:T|null=null;
  get(){return this.current;}
  replace(value:T){const old=this.current;this.current=value;return old;}
  set(value:T|null){this.current=value;}
}
export function scopedCell<T extends object>(){
  const local=new Cell<T>();
  return {
    with<R>(f:(cell:Cell<T>)=>R){return f(local);},
    get(){return local.get();}
  };
}

// Only emitted after checking the empty assertion and the OnDrop implementation.
// No Rust thread hand-off is performed in this single-worker adapter.
export const sync={assert_dyn_sync<T extends object>(){}};
export const rustc_data_structures={
  defer(f:()=>void){return {[Symbol.dispose]:f};}
};

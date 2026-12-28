export class MonoItem {constructor(readonly node:string,readonly span:string){}}
export type TyCtxt={
  items_of_instance:(instance:string,mode:number)=>MonoItem[],
  def_id:(instance:string)=>string,
  def_path_str:(id:string)=>string
};
export enum CollectionMode { UsedItems }
export class Limit {
  constructor(readonly depth=128){}
  value_within_limit(n:number){return n<=this.depth;}
}
class Visited {
  seen=new Set<string>();
  insert(id:string){
    if(this.seen.has(id))return false;
    this.seen.add(id);
    return true;
  }
}
export class SharedState {
  visited=new Visited();
  usage_map=new Map<string,MonoItem[]>();
}

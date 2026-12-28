import {IndexedRows,RecordSlice,Iterator,ThinVec,U32,type debug_fmt} from "../src/collections";
import {write_mir_graphviz} from "../output/rustc_middle/src/mir/graphviz";
import type {Body,TyCtxt} from "../output/rustc_middle/src/mir/@graphviz";
class Text{
  constructor(private text:string){}
  debug(out:debug_fmt.Formatter){return out.write_str(this.text);}
}
class Kind{
  fmt_head(out:debug_fmt.Formatter){return out.write_str("goto");}
  fmt_successor_labels(){return [""]; }
}
class Terminator{
  kind=new Kind;
  successors(){return new Iterator([0]);}
}
class Source{
  constructor(readonly index:number){}
  def_id(){return {krate:0,index:this.index};}
}
class Key{
  constructor(readonly i:number){}
  to_def_id(){return {krate:0,index:this.i};}
}
class Mode{
  constructor(readonly enabled:boolean){}
  is_mut(){return this.enabled;}
}
class Local{
  ty:Text;
  mutability:Mode;
  constructor(i:number){this.ty=new Text("T"+i+"<&>");this.mutability=new Mode(i===3);}
}
class Info{
  name="x";
  value=new Text("🦀\n中");
}
export class Mir implements Body<void>{
  source:Source;
  basic_blocks:IndexedRows<number,{is_cleanup:boolean;statements:ThinVec<Text>;terminator:Terminator}>;
  constructor(index:number){
    this.source=new Source(index);
    const statements=ThinVec.new<Text>();
    statements.push(new Text("x < y"));
    this.basic_blocks=new IndexedRows([{is_cleanup:false,statements,terminator:new Terminator()}],U32);
  }
  args_iter(){return [1,2];}
  vars_and_temps_iter(){return [3];}
  local_decls=new RecordSlice([new Local(0),new Local(1),new Local(2),new Local(3)]);
  return_ty(){return this.local_decls.at(0).ty;}
  var_debug_info=[new Info];
}
export class Context implements TyCtxt<void>{
  sess={opts:{unstable_opts:{graphviz_dark_mode:true,graphviz_font:"mono"}}};
  mir_keys(){return [new Key(0),new Key(1),new Key(2)];}
  is_trivial_const(id:Key){return id.i===0;}
  is_const_fn(id:Key){return id.i===1;}
  optimized_mir(id:Key){return new Mir(id.i);}
  mir_for_ctfe(id:Key){return new Mir(id.i+10);}
  instance_mir(instance:{tag:"Item";data:{krate:number;index:number}}){return new Mir(instance.data.index);}
  def_path_str(id:{krate:number;index:number}){return 'say"'+id.index;}
}
export class Sink{
  text="";
  write_str(data:string){
    this.text+=data;
    return {ok:true as const,value:undefined};
  }
}
if(import.meta.main){
  const sink=new Sink();
  const result=write_mir_graphviz(new Context(),sink);
  if(!result.ok)throw result.error;
  console.log(sink.text);
}

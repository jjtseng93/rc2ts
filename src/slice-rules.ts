// Lower single-arm expression and identifier repetitions. Resolve captures
// before emitting a transcriber; in particular the nested repetition in a
// locally defined rule refers to the outer '$' token capture.
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";
import {importRules} from "./macro-imports";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import * as host from "./host-slice";

type ArrayRule={type:string;create:host.ident[0]};
export class SliceRules{
  readonly types=new Map<string,host.ident[1]>([["u8",host.u8]]);
  readonly units=new Set<string>();
  readonly leaves=new Map<string,string>();
  readonly arrays=new Map<string,ArrayRule>();
  readonly checks=new Set<string>();
  readonly repeats=new Set<string>();
  readonly names=new Set(["$ref","array","macro_rules","struct","expr","ty","ident","tt","_","__","ref","$let","$static","u8","assert_eq","main"]);
  reserve(id:string){
    ensure(typeName(id)===id&&!this.names.has(id),"duplicate or reserved name "+id);
    this.names.add(id);
  }
  record(name:string,unit:boolean){
    this.reserve(name);
    if(unit)this.units.add(name);
    this.types.set(name,host.struct(unit?undefined:host.u8));
    return "const "+name+" = struct("+(unit?"":"u8")+")";
  }
  define(name:string,row:Row){
    this.reserve(name);
    const rules=importRules(row,true);
    ensure(rules.length===1,"expected one transcriber");
    const [{pattern,expansion}]=rules;
    const scalar=shape(pattern,"$@arg:expr");
    if(scalar){
      const id=expansion[0];
      ensure(expansion.length===1&&this.units.has(id),"expected unit expression");
      this.leaves.set(name,id);
      return "const "+name+" = macro_rules(($"+scalar.arg+": expr) => "+id+"())";
    }
    const many=shape(pattern,"$($@arg:expr),* $(,)?");
    if(many){
      const direct=shape(expansion,"[$(@ctor($@arg)),*]",{...many});
      const indirect=shape(expansion,"[$(@ctor!($@arg)),*]",{...many});
      const type=direct?.ctor??this.leaves.get(indirect?.ctor??"");
      ensure(type&&type!=="u8"&&this.units.has(type)===!!indirect,"unsupported array repetition");
      const ctor=this.types.get(type);ensure(ctor,"unknown array element");
      this.arrays.set(name,{type,create:host.array(ctor)});
      const fn=(direct??indirect)!.ctor,arg="$"+many.arg;
      return "const "+name+" = array(("+arg+": expr) => "+fn+"("+arg+"))";
    }
    const p=shape(pattern,"$@e:expr,$@t:ty $(,)?");
    if(p){
      ensure(p.e!==p.t&&shape(expansion,`{
        const @first:$@t=$@e;
        const fn @fn()->$@t{$@e}
        static @second:$@t=@fn();
        let @runtime=$@e;
        assert_eq!(@first,@runtime);
        assert_eq!(@second,@runtime);
      }`,p),"unsupported const comparison");
      const {first,second,fn,runtime}=p,e="$"+p.e,t="$"+p.t;
      const local=new Set(["assert_eq","ty"]);
      for(const id of [first,second,fn,runtime]){
        ensure(typeName(id)===id&&!local.has(id),"ambiguous const name");local.add(id);
      }
      this.checks.add(name);
      return `const ${name} = macro_rules(<${t}>(${e}: (t?: ty) => ${t}, ${t}: ty) => {
    const ${first}: ${t} = ${e}(${t})
    function ${fn}(): ${t} { return ${e}(${t}) }
    const ${second}: ${t} = ${fn}()
    let ${runtime} = ${e}()
    assert_eq(${first}, ${runtime})
    assert_eq(${second}, ${runtime})
})`;
    }
    const r=shape(pattern,"($($@d:tt $@p:ident)*); $($($@v:ident),+);*: $($@test:tt)*");
    ensure(r&&new Set(Object.values(r)).size===4&&shape(expansion,`macro_rules! @single {
      ($($@d $@p:ident),*) => { $($@test)* }
    }
    $(@single!($($@v),+);)*
    `,r),"unsupported nested repetition");
    ensure(typeName(r.single)===r.single&&r.single!=="value","invalid local macro");
    const v="$"+r.v,test="$"+r.test;
    this.repeats.add(name);
    return `const ${name} = macro_rules((${v}: ident[], ${test}: tt) => {
    function ${r.single}([$arr, $Ty]: ident) { ${test}($arr, $Ty) }
    for (const value of ${v}) ${r.single}(value)
})`;
  }
}

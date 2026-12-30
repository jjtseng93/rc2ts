// The declarative macros produce real borrowed statics, constructors and
// impls. Read the expansion under the caller's imports, then resolve the
// nested pass rule and the Lint type in the definition's crate. Declarations
// can be collected before reading an impl or function that refers to them.
import {StaticProvider} from "./host-static-provider";
import {Initializer} from "./host-statics";
import {metadataAttribute,attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {declaration,type Declaration,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {sections} from "./expansion-bridge";
import {configure,groupEnd,rustTokens} from "./rust";

type MacroItem=Declaration & {kind:"macro";name:string;notes:Row;modifiers?:Row};
type Entry={key:string;def:string;docs:Row;binding:Declaration};
type Pass={name:string;header?:string;keys:string[];docs:Row;decl?:Declaration;impls:Declaration[];members:Row};

function verify(value:unknown,key:string):asserts value {
  if(!value)throw SyntaxError("unverified lint declaration "+key);
}
function has(row:Row,source:string){
  const expected=rustTokens(source);
  return row.some((t,i)=>t===expected[0]&&expected.every((k,j)=>k===row[i+j]));
}
function notes(attrs:Row[]){
  return attrs.map(attr=>{
    verify(metadataAttribute(attr),attr[0]);
    return attributeComment(["#","[",...attr,"]"]);
  });
}

export class LintMacros {
  readonly statics:Entry[]=[];
  readonly passes:Pass[]=[];
  readonly native=new Set<string>();
  private provider?:StaticProvider;
  private owner?:RecordScope;
  private readonly names=new Set<string>();
  private readonly foreign=new Map<string,string>();
  constructor(private readonly index:RecordIndex, private readonly compat:string,
              private readonly flags?:ReadonlySet<string>){}
  get table(){
    verify(this.provider,"missing static");
    return this.provider;
  }
  private bind(name:string){
    verify(!this.names.has(name),name);
    this.names.add(name);
  }
  // Caller-supplied argument lists are checked against the original matcher.
  // For a direct impl we also keep the expansion in the defining module,
  // where its crate path is spelled 'crate', for verification of the body.
  add(item:MacroItem){
    this.foreign.clear();
    const {scope}=this.index,{row,start,name}=item;
    const open=start+2;
    verify(!item.vis&&!item.modifiers?.length&&row[start]===name&&row[start+1]==="!"&&
      ["(","{","["].includes(row[open]),name);
    const end=groupEnd(row,open);
    verify(end+Number(row[open]!=="{")===row.length&&(row[open]==="{"||row[end]===";"),name);
    const macro=scope.macro([name]),args=row.slice(open+1,end-1);
    verify(macro?.owner.local&&macro.owner!==scope,name);
    const raw=scope.expand([name],args);
    verify(raw,name);
    const expanded=this.flags&&raw.includes("cfg_attr")?configure(raw,this.flags):raw;
    const {owner}=macro,docs=[...item.notes,...notes(item.attrs)];
    verify(!this.owner||this.owner===owner,"provider mismatch");
    this.owner=owner;
    const d=declaration(expanded),kind=expanded[d.start];
    if(kind==="static"){
      const body=expanded.slice(d.start),origin=body[4],record=typeName(body[6]),key=typeName(body[1]);
      const b=scope.find([origin,record]);
      verify(body[2]===":"&&body[3]==="&"&&origin?.startsWith("$crate:")&&body[5]==="::"&&
        body[7]==="="&&body.at(-1)===";"&&record==="Lint"&&b?.kind==="struct"&&
        b.name===record&&b.owner===owner,key);
      this.bind(key);
      const table=this.provider??=new StaticProvider(this.index,owner,record,this.compat,new Map());
      // Tool lints borrow a record directly. Free-standing lints wrap the
      // same expression in a block with imports local to the initializer.
      let init=body.slice(8,-1);
      if(init[0]==="{"){
        verify(groupEnd(init,0)===init.length,key);
        init=init.slice(1,-1);
      }
      const def=new Initializer(table,key,this.native).render(init,origin,!!d.vis);
      const entry={key,def,docs:[...docs,...notes(d.attrs)],binding:d};
      this.statics.push(entry);
      return entry;
    }
    let pass:Pass;
    if(kind==="struct"){
      const at=d.start;
      verify(d.vis==="pub"&&d.attrs.at(-1)?.join(" ")==="derive ( Copy , Clone )"&&expanded[at+2]===";"&&
        ["Clone","Copy"].every(id=>scope.prelude(id)&&!scope.macro([id])),name);
      const decl=declaration(expanded.slice(0,at+3)),id=typeName(expanded[at+1]);
      const inner=new MethodSyntax(expanded.slice(at+3)),origin=inner.take();
      verify(origin.startsWith("$crate:"),id);
      inner.need("::");
      const nested=scope.macro([origin,inner.take()]);
      verify(nested?.owner===owner,id);
      inner.need("!");
      const input=inner.group("(");
      inner.need(";");inner.done();
      pass=this.pass(owner,nested.name,input,[...docs,...notes(d.attrs.slice(0,-1))],decl);
      verify(pass.name===id,id);
    }else{
      verify(kind==="impl"&&!d.attrs.length&&!d.vis,name);
      pass=this.pass(owner,macro.name,args,docs);
    }
    this.bind(pass.name);
    this.passes.push(pass);
    return pass;
  }
  private pass(owner:RecordScope,rule:string,input:Row,docs:Row,decl?:Declaration):Pass {
    const {scope}=this.index;
    const name=typeName(input[0]);
    if(!decl){
      const b=scope.find([name]);
      verify(b?.kind==="struct"&&b.owner===scope&&b.name===name,"impl target "+name);
    }
    verify(input[1]==="=>"&&input[2]==="["&&groupEnd(input,2)===input.length&&
      ["stringify","vec"].every(k=>scope.prelude(k)&&!scope.macro([k])),name);
    const keys=parts(input.slice(3,-1)).map(r=>{
      verify(r.length===1,"static expression");
      return typeName(r[0]);
    });
    const expanded=owner.expand([rule],input),list=keys.join(",");
    verify(expanded&&shape(expanded,
      "impl crate::LintPass for @name { fn name(&self)-> &'static str { stringify!(@name) } "+
      "fn get_lints(&self)->crate::LintVec { vec!["+list+"] } } "+
      "impl @name { #[allow(unused)] pub fn lint_vec()->crate::LintVec { vec!["+list+"] } }",{name})&&
      has(owner.source().tokens,"pub type LintVec=Vec<&'static Lint>;")&&
      has(owner.source().tokens,"pub trait LintPass { fn name(&self)-> &'static str; fn get_lints(&self)->LintVec; }"),rule);
    const at=groupEnd(expanded,expanded.indexOf("{"));
    const impls=[declaration(expanded.slice(0,at)),declaration(expanded.slice(at))];
    const values="["+keys.join(", ")+"]";
    const members=decl?["constructor() { super("+JSON.stringify(name)+", "+values+"); }"]:
      ["name() { return "+JSON.stringify(name)+"; }","get_lints(): Lint[] { return "+values+"; }",
        "static lint_vec(): Lint[] { return "+values+"; }"];
    const header=decl?"export class "+name+" extends declare_lint_pass<Lint>":undefined;
    return {name,keys,docs,decl,impls,members,header};
  }
  // A pass may refer to a glob-imported static. Check both the defining
  // invocation and the actual exported binding before linking its module.
  private imported(key:string){
    if(this.foreign.has(key))return;
    const {scope}=this.index,b=scope.find([key]);
    verify(b?.kind==="static"&&b.owner.local&&b.owner!==scope,key);
    const matches=sections(b.owner.source().tokens).items.filter(({body})=>{
      if(!body.includes(b.name)||body[1]!=="!"||body[2]!=="{"||groupEnd(body,2)!==body.length||
         b.owner.macro([body[0]])?.owner!==this.table.owner)return false;
      const row=b.owner.expand([body[0]],body.slice(3,-1));
      if(!row)return false;
      const d=declaration(row);
      if(d.vis!=="pub"||!d.attrs.every(a=>metadataAttribute(a)))return false;
      const type=b.owner.find([row[d.start+4],"Lint"]);
      return type?.owner===this.table.owner&&type.name==="Lint"&&
        row.slice(d.start,d.start+8).join(" ")==="static "+b.name+" : & "+row[d.start+4]+" :: Lint =";
    });
    verify(matches.length===1&&this.index.load(b.owner)?.includes("export const "+b.name+" = new Lint("),key);
    const binding=b.name+(key===b.name?"":" as "+key);
    this.foreign.set(key,"import { "+binding+" } from "+JSON.stringify(this.index.link(b.owner))+";");
  }
  // Every static referenced by a pass must have an actual declaration.
  // Local references can go forward, and a pass can name a static twice.
  verify(){
    const {table}=this,locals=new Set(this.statics.map(s=>s.key));
    for(const pass of this.passes)for(const key of pass.keys)if(!locals.has(key))this.imported(key);
    for(const key of [...table.used,...this.native,"Object","Readonly","declare_lint_pass","$freeze"])
      verify(!this.names.has(key),key);
  }
  publish(){
    this.verify();
    const {table}=this,extended=table.used.size>2;
    const future=table.used.size===4&&table.used.has("edition_semantics_change")&&table.used.has("Edition");
    const suffix=!extended?"pass":future?"future":"pass."+[...table.used].join(".");
    const {spec}=table.publish(suffix,extended);
    const runtime=[...this.native];
    if(this.passes.some(p=>p.decl))runtime.unshift("declare_lint_pass");
    if(table.freezes)runtime.push("$freeze");
    const imports=[...this.foreign.values(),"import { "+[...table.used].join(", ")+" } from "+JSON.stringify(spec)+";"];
    if(runtime.length)imports.push("import { "+runtime.join(", ")+" } from "+JSON.stringify(this.compat)+";");
    return {spec,imports};
  }
}

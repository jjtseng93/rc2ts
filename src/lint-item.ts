// Late visitors can inspect an item and query the caller's type context.
// Every accepted call checks its inputs, its declaring scope and its result.
import type {RecordIndex,RecordScope} from "./record-index";
import {parts,outside,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {recordFields,typeName,pathAt} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {rustTokens,groupEnd} from "./rust";
import {indent} from "./record-code";
import {shape} from "./record-repetitions";
import {attributeTag} from "./lint-find";
import {numericEnum} from "./unit-enum";

function verify(ok:unknown,what:string):asserts ok{if(!ok)throw SyntaxError("invalid lint input "+what);}
function signature(s:RecordScope|undefined,syntax:string){
  const pattern=rustTokens(syntax),row=s?.source().tokens;
  verify(row?.some((t,i)=>t===pattern[0]&&pattern.every((v,j)=>v===row[i+j])),syntax);
}
function one(row:Row,wanted:string){
  verify(row.length===1&&row[0]===wanted,wanted);
}
type Value={code:string;type:string};
export class ItemHandler{
  readonly diags=new Map<string,string>();
  readonly runtime=new Set<string>();
  readonly macros=new Set<string>();
  readonly constants:Row=[];
  readonly imports=new Map<string,string>();
  private vars=new Map<string,string>();
  private output?:string;
  private scope:RecordScope;
  private queries:RecordScope;
  private tcx:RecordScope;
  private methods=new Set<string>();
  private types=new Set<string>();
  private kind?:string;
  private extra=new Map<string,string>();
  constructor(private index:RecordIndex,private lint:string,private p:Record<string,string>,private hir:RecordScope,cx:RecordScope,private uses:import("./use").Use[],private qualified:boolean){
    this.scope=index.scope;
    const tcx=cx.find(["TyCtxt"])?.owner;
    const queries=tcx?.find(["crate","queries"])?.owner.child("queries");
    verify(tcx&&queries&&p.expr==="Item","item queries");
    this.queries=queries;this.tcx=tcx;
    signature(cx,"pub tcx:TyCtxt<'tcx>,");
    signature(hir,"pub struct Item<'hir> { pub owner_id:OwnerId, pub kind:ItemKind<'hir>, pub span:Span,");
    signature(hir.find(["OwnerId"])?.owner,"pub fn to_def_id(self)->DefId");
    this.bind(p.arg,"Item");this.bind(p.cx,"Context");
  }
  private bind(id:string,type:string){
    verify(!this.vars.has(id)&&!this.scope.find([id])&&!["self","record","Iterator",this.lint].includes(id),"binding "+id);
    this.vars.set(typeName(id),type);
  }
  private enumValue(row:Row,expected:string){
    const {path,end}=pathAt(row);
    const v=this.scope.variant(path),b=this.scope.find([path[0]]);
    verify(end===row.length&&path.length===2&&v&&b&&b.name===expected&&b.owner===v.owner&&v.name===expected,expected);
    const id=typeName(path[0]);
    verify(!this.vars.has(id),"unshadowed enum");
    if(!this.extra.has(id)){
      let spec:string;
      if(b.expandedDeclaration){
        const {row,start}=b.expandedDeclaration;
        verify(b.owner.id==="rustc_attr_ir::lang_items"&&row[start]==="enum"&&row[start+2]==="{","language table");
        const body:Row=[];
        for(let i=start+3;i<row.length-1;i++){
          if(row[i]==="#"){
            verify(["doc","allow","stable"].includes(row[i+2]),"language attribute");
            i=groupEnd(row,i+1)-1;
          }else body.push(row[i]);
        }
        const ts=numericEnum(expected,body,b.owner.id+"::"+expected).ts;
        spec=this.index.provide(b.owner,expected,ts);
      }else{
        verify(b.owner.id==="rustc_type_ir::interner","enum owner");
        const use=this.uses.find(u=>u.local===id);
        verify(use,"enum import");
        spec=this.index.typeImport(this.scope,use.path);
        verify(spec.startsWith("enum:")||spec===b.owner.id+"::"+expected,"enum declaration");
      }
      this.imports.set(id,"import { "+expected+(expected===id?"":" as "+id)+" } from "+JSON.stringify(spec)+";");
      this.extra.set(id,"import("+JSON.stringify(spec)+")."+expected);
    }
    return {code:id+"."+typeName(v.variant),type:this.extra.get(id)!};
  }
  private pred(row:Row){
    const c=new MethodSyntax(row);c.need("|");const id=typeName(c.take());c.need("|");
    const body=c.peek()==="{"?new MethodSyntax(c.group("{")):c;
    const neg=body.accept("!");
    body.need(this.p.cx,".","tcx",".");
    const m=body.take(),args=parts(body.group("("),true);
    body.done();c.done();
    verify(args.length===2&&shape(args[0],"@v.def_id()",{v:id})&&!this.vars.has(id)&&!this.scope.find([id]),"predicate");
    const lang=m==="is_lang_item";
    verify(lang||m==="is_implicit_trait",m);
    if(lang){
      const middle=this.tcx.find(["crate","middle"])?.owner.child("middle");
      signature(middle?.child("lang_items"),"pub fn is_lang_item(self, def_id:DefId, lang_item:LangItem)->bool");
    }else signature(this.tcx,"pub fn is_implicit_trait(self,def_id:DefId,including_sized:IncludeSizedImplicitBounds,)->bool");
    const arg=this.enumValue(args[1],lang?"LangItem":"IncludeSizedImplicitBounds");
    this.methods.add(m+"(id: DefId, value: "+arg.type+"): boolean;");
    return {id,expr:(neg?"!":"")+this.p.cx+".tcx."+m+"("+id+".def_id(), "+arg.code+")"};
  }
  private iter(c:MethodSyntax,code:string){
    signature(this.queries,"query explicit_super_clauses_of(key:DefId)->ty::EarlyBinder<'tcx,&'tcx [(ty::Clause<'tcx>,Span)]>");
    this.methods.add("explicit_super_clauses_of(id: DefId): { iter_identity_copied(): ReadonlyArray<{ skip_norm_wip(): readonly [Clause, Span] }> };");
    this.types.add("interface Clause { as_trait_clause(): { def_id(): DefId } | null }");
    c.need(".","iter_identity_copied","(",")",".","map");
    const mapper=shape(c.group("("),"@u::skip_norm_wip");
    const un=mapper&&this.scope.find([mapper.u]);
    verify(un?.kind==="type"&&un.name==="Unnormalized","unnormalized mapper");
    signature(un.owner,"pub type Unnormalized<'tcx,T> = ir::Unnormalized<TyCtxt<'tcx>,T>;");
    signature(un.owner.find(["ir","Unnormalized"])?.owner,"pub fn skip_norm_wip(self)->T { self.value }");
    const binder=un.owner.find(["ir","EarlyBinder"])?.owner;
    signature(binder,"pub fn iter_identity_copied(self)->IterIdentityCopied<I,Iter>");
    signature(binder,"pub fn def_id(&self)->I::TraitId");
    signature(un.owner.find(["crate","ty","Clause"])?.owner,"pub fn as_trait_clause(self)->Option<ty::Binder<'tcx,TraitClause<'tcx>>>");
    c.need(".","filter_map");
    const select=shape(c.group("("),"|(@clause,_)|@clause.as_trait_clause()");
    verify(select,"clause selection");
    // Fuse a chain consumed immediately by count(). A separate JS array
    // per stage would process later clauses before visiting earlier ones.
    const clause=typeName(select.clause),filters:Row=[];
    let pred:string|undefined;
    while(c.accept(".","filter")){
      const step=this.pred(c.group("("));
      verify(!pred||pred===step.id,"consistent filter parameter");
      pred=step.id;
      filters.push(step.expr);
    }
    verify(pred&&pred!==clause&&!this.vars.has(clause)&&!this.scope.find([clause]),"filter bindings");
    const value=[clause,pred,this.p.cx].includes("value")?"$value":"value";
    const body=["let ["+clause+"] = "+value+".skip_norm_wip();",
      "let "+pred+" = "+clause+".as_trait_clause();",
      "return "+pred+" !== null && "+filters.join("\n    && ")+";"];
    return {code:code+".iter_identity_copied().filter("+value+" => {\n"+indent(body.join("\n"))+"\n})",type:"Iterator"};
  }
  private expr(row:Row,want?:string):Value{
    const c=new MethodSyntax(row),id=c.take();
    let code=id,type=this.vars.get(id);
    verify(type,"bound value "+id);
    while(c.accept(".")){
      const k=typeName(c.take()); code+="."+k;
      if(c.peek()!=="("){
        if(type==="Context"&&k==="tcx")type="TyCtxt";
        else if(type==="Item"&&k==="owner_id")type="OwnerId";
        else if(type==="Item"&&k==="span")type="Span";
        else if(type==="TyCtxt"&&k==="sess"){
          signature(this.tcx,"pub sess: &'tcx Session,");
          type="Session";
        }
        else throw SyntaxError("unknown field "+code);
        continue;
      }
      const args=parts(c.group("("),true);
      if(type==="OwnerId"&&k==="to_def_id"&&!args.length){
        type="DefId";code+="()";
      }else if(type==="TyCtxt"&&args.length===1){
        code+="("+this.expr(args[0],"DefId").code+")";
        if(k==="explicit_super_clauses_of"){
          const v=this.iter(c,code);type=v.type;code=v.code;
        }else{
          const span=k==="def_span";
          verify(span||k==="is_dyn_compatible"||k==="type_alias_is_checked","query "+k);
          const param=span?"def_id":k==="is_dyn_compatible"?"trait_id":"key";
          signature(this.queries,"query "+k+"("+param+":DefId)->"+(span?"Span":"bool"));
          this.methods.add(k+"(id: DefId): "+(span?"Span":"boolean")+";");
          type=span?"Span":"bool";
        }
      }else if(type==="Span"&&k==="shrink_to_lo"&&!args.length){
        signature(this.scope.find(["rustc_span","Span"])?.via,"pub fn shrink_to_lo(self)->Span");
        code+="()";
      }else if(type==="Session"&&k==="source_map"&&!args.length){
        const session=this.tcx.find(["Session"])?.owner;
        signature(session,"pub fn source_map(&self)->&SourceMap");
        type="SourceMap";code+="()";
      }else if(type==="SourceMap"&&k==="indentation_before"&&args.length===1){
        const session=this.tcx.find(["Session"])?.owner;
        signature(session?.find(["SourceMap"])?.owner,"pub fn indentation_before(&self,sp:Span)->Option<String>");
        this.methods.add("readonly sess: { source_map(): { indentation_before(span: Span): string | null } };");
        type="OptionString";code+="("+this.expr(args[0],"Span").code+")";
      }else if(type==="OptionString"&&k==="unwrap_or_default"&&!args.length){
        type="String";this.runtime.add("Option");
        code="Option("+code.slice(0,-(".unwrap_or_default".length))+").unwrap_or_default()";
      }else if(type==="Iterator"&&k==="count"&&!args.length){
        type="usize";code=code.slice(0,-6)+".length";
      }else throw SyntaxError("unknown method "+code);
    }
    c.done();verify(!want||want===type,"value "+code);
    return {code,type};
  }
  private diagnostic(row:Row){
    const {path,end}=pathAt(row),b=this.scope.find(path),d=b?.owner.source().items.get(b.name);
    verify(b&&b.kind==="struct"&&d&&d.attrs.some(a=>shape(a,"derive(Diagnostic)")),"diagnostic record");
    const open=d.row.indexOf("{",d.start);
    verify(open>=0&&groupEnd(d.row,open)===d.row.length&&row[end]==="{"&&groupEnd(row,end)===row.length,"literal");
    const fields=recordFields(d.row.slice(open+1,-1),a=>["label","suggestion"].includes(a[0]));
    const data=recordInitializer(row.slice(end+1,-1),fields.keys());
    verify(!data.base&&!this.output,"complete diagnostic");
    const types:Row=[],entries:Row=[];
    for(const {key,value,shorthand} of data.fields){
      const field=fields.get(key)!;
      verify(this.scope.accessible(b.owner,field.vis)&&field.type.length===1,"visible field");
      const type=typeName(field.type[0]);
      verify(type==="String"&&b.owner.prelude(type)||["Ident","Span"].includes(type)&&b.owner.find([type])?.owner===this.hir.find([type])?.owner,"diagnostic field");
      const code=this.expr(value,type).code;
      types.push(key+": "+(type==="String"?"string":type));
      entries.push(shorthand?key:key+": "+code);
    }
    const name=typeName(path.at(-1)!);
    let decl="export interface "+name+" { "+types.join("; ")+" }";
    if(path.length>1){
      verify(path.length===3&&path[0]==="crate"&&b.owner===this.scope.find(["crate",path[1]])?.owner.child(path[1]),"module");
      const mod=typeName(path[1]);
      this.diags.set(mod,"export namespace "+mod+" { "+decl+" }");
      this.output=mod+"."+name;
    }else{this.diags.set(name,decl);this.output=name;}
    return "record<"+this.output+">({ "+entries.join(", ")+" })";
  }
  private stmt(row:Row){
    const c=new MethodSyntax(row);
    if(c.accept("let")){
      const name=c.take();
      if(c.accept("=")){
        const value=this.expr(c.rest());
        this.bind(name,value.type);
        return "let "+name+" = "+value.code+";";
      }
      const {path,end}=pathAt(row,1),v=this.scope.variant(path);
      verify(v&&v.owner===this.hir&&v.name==="ItemKind"&&!this.kind,"pattern");
      const item=this.hir.source().items.get(v.name)!;
      verify(item.row.some((t,j)=>t===v.variant&&item.row[j+1]==="("),"tuple variant");
      verify(shape(row.slice(end),"(..) = @arg.kind else { return }",{arg:this.p.arg}),"early return");
      this.kind="readonly kind: { readonly tag: string }";
      return 'if ('+this.p.arg+'.kind.tag !== "'+v.variant+'") return;';
    }
    if(c.accept("return")){c.done();return "return;";}
    c.need(this.p.cx,".","emit_span_lint");
    const args=parts(c.group("("),true);c.done();
    verify(args.length===3,"lint call"); one(args[0],this.lint);
    const entries=[this.lint,this.expr(args[1],"Span").code,this.diagnostic(args[2])];
    return this.p.cx+".emit_span_lint(\n"+indent(entries.join(",\n"))+"\n);";
  }
  private condition(row:Row):string{
    const or=outside(row,"||");
    if(or<row.length)return this.condition(row.slice(0,or))+" || "+this.condition(row.slice(or+1));
    if(row[1]==="!"&&row[2]==="("&&groupEnd(row,2)===row.length){
      const args=row.slice(3,-1),a=shape(args,"@cx.tcx,@id,@name",{cx:this.p.cx});
      verify(a&&this.vars.get(a.id)==="DefId"&&!this.vars.has(a.name)&&!this.macros.size,"attribute test");
      const tag=attributeTag(this.scope,row[0],args,a.cx,a.id,a.name);
      signature(this.tcx.find(["crate","ty","Ty"])?.owner,
        "impl<'tcx> rustc_attr_ir::HasAttrs<'tcx,TyCtxt<'tcx>> for DefId {fn get_attrs(self,tcx:&TyCtxt<'tcx>)->&'tcx [rustc_attr_ir::Attribute]");
      this.macros.add("find_attr");
      this.constants.push("const "+a.name+" = "+tag+";");
      return "find_attr("+a.cx+".tcx, "+a.id+", "+a.name+")";
    }
    const test=outside(row,">");
    if(test<row.length){
      verify(test+2===row.length&&/^\d+$/.test(row[test+1])&&Number.isSafeInteger(Number(row[test+1])),"count");
      return this.expr(row.slice(0,test),"usize").code+" > "+row[test+1];
    }
    return this.expr(row,"bool").code;
  }
  block(row:Row):string{
    const out:Row=[];
    for(let i=0;i<row.length;){
      if(row[i].startsWith("//")){out.push(row[i++]);continue;}
      if(row[i]==="if"){
        const outer=this.vars;
        this.vars=new Map(outer);
        let at=i+1,pre="",guard="";
        if(row[at]==="let"){
          const {path,end}=pathAt(row,at+1),v=this.scope.variant(path);
          verify(v&&v.owner===this.hir&&v.name==="ItemKind"&&!this.kind,"variant guard");
          const arm=groupEnd(row,end);
          const pattern=shape(row.slice(end,arm+5),"{ @field, .. } = @arg.kind &&",{arg:this.p.arg});
          verify(pattern,"record pattern");
          const decl=this.hir.source().items.get(v.name)!;
          const from=decl.row.findIndex((t,j)=>t===v.variant&&decl.row[j+1]==="{");
          verify(from>=0,"struct variant");
          const field=recordFields(decl.row.slice(from+2,groupEnd(decl.row,from+1)-1)).get(pattern.field);
          verify(field?.type.join(" ")==="Ident","ident field");
          this.bind(pattern.field,"Ident");
          this.types.add("interface Ident { readonly name: string }");
          this.kind="readonly kind: { readonly "+v.variant+": { readonly "+pattern.field+": Ident } } | { readonly tag: string }";
          guard='"'+v.variant+'" in '+this.p.arg+'.kind';
          pre="let { "+pattern.field+" } = "+this.p.arg+".kind."+v.variant+";\n";
          at=arm+5;
        }
        const start=outside(row,"{",at),end=groupEnd(row,start);
        const cond=this.condition(row.slice(at,start));
        const body=this.block(row.slice(start+1,end-1));
        this.vars=outer;
        const test="if ("+cond+") {\n"+indent(body)+"\n}";
        out.push(guard?"if ("+guard+") {\n"+indent(pre+test)+"\n}":test);
        i=end;
      }else{
        const end=outside(row,";",i);
        verify(end<row.length,"statement");
        const before=this.vars.size;
        out.push(this.stmt(row.slice(i,end)));
        if(before!==this.vars.size&&this.vars.get(row[i+1])==="Iterator"){
          const after=row.slice(end+1),id=row[i+1];
          verify(after[0]==="if"&&after[1]===id&&after[2]==="."&&after[3]==="count"&&
            after.filter(v=>v===id).length===1,"immediate consuming count");
        }
        i=end+1;
      }
    }
    return out.join("\n");
  }
  inputs(trait:string,fn:string,spec:string){
    verify(this.kind&&this.output,"diagnostic output");
    const {module,context}=this.p;
    const methods=`export interface ${context} {
    readonly tcx: {
${indent(indent([...this.methods].join("\n")))}
    };
    emit_span_lint(lint: Lint, span: Span, diagnostic: ${this.output}): void;
}
export interface ${trait} {
    name(): string;
    get_lints(): Lint[];
    ${fn}(cx: ${context}, item: ${module}.Item): void;
}`;
    return `import type { Lint } from "${spec}";
interface Span { shrink_to_lo(): Span }
interface DefId { readonly index: number; ${this.macros.size?'get_attrs(cx: '+(this.qualified?'crate.':'')+context+'["tcx"]): readonly ({tag:0;v0:number|{tag:number}}|{tag:1|2})[];':""} }
${[...this.types].join("\n")}
export namespace ${module} {
    interface Item {
        readonly owner_id: { to_def_id(): DefId };
        readonly span: Span;
        ${this.kind};
    }
}
${[...this.diags.values()].join("\n")}
${this.qualified?"export namespace crate {\n"+indent(methods)+"\n}":methods}
`;
  }
}

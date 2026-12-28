// Late visitors can inspect an item and query the caller's type context.
// Every accepted call checks its inputs, its declaring scope and its result.
import type {RecordIndex,RecordScope} from "./record-index";
import {parts,outside,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {recordFields,typeName,pathAt,variants} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {rustTokens,groupEnd} from "./rust";
import {indent,stringToken} from "./record-code";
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
export function languageTable(index:RecordIndex,id:string,expected:string,scope=index.scope){
  const b=scope.find([id]);
  verify(b?.expandedDeclaration&&b.name===expected,"language enum");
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
  return index.provide(b.owner,expected,ts);
}
export class ItemHandler{
  readonly diags=new Map<string,string>();
  readonly runtime=new Set<string>();
  readonly macros=new Set<string>();
  readonly constants:Row=[];
  readonly imports=new Map<string,string>();
  readonly modules=new Map<string,Map<string,string>>();
  unit=false;
  private usePath=false;
  readonly tagged=new Map<string,string>();
  private literal(path:Row,value:string){
    const [id,name]=path.map(typeName);
    verify(path.length===2&&this.uses.some(u=>u.local===id)&&!this.vars.has(id),"unshadowed imported module");
    const entries=this.modules.get(id)??new Map<string,string>();
    verify(!entries.has(name)||entries.get(name)===value,"consistent constant");
    entries.set(name,value);this.modules.set(id,entries);
    return id+"."+name;
  }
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
        spec=languageTable(this.index,id,expected);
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
  private matches(row:Row){
    verify(this.scope.prelude("matches")&&!this.scope.macro(["matches"]),"builtin matches!");
    const args=parts(row,true);
    verify(args.length===2,"matches operands");
    const input=this.expr(args[0]),pattern=args[1];
    if(input.type==="Symbol"){
      const keys:Row=[];
      for(let i=0;i<pattern.length;){
        const {path,end}=pathAt(pattern,i),binding=this.scope.find(path);
        verify(binding?.symbolValue!==undefined,"symbol pattern");
        keys.push(this.literal(path,binding.symbolValue));
        if(end===pattern.length)break;
        verify(pattern[end]==="|"&&end+1<pattern.length,"or pattern");i=end+1;
      }
      verify(keys.length,"empty match");
      this.runtime.add("matchesTag");
      return "matchesTag("+[input.code,...keys].join(", ")+")";
    }
    verify(input.type==="OptionRes"&&pattern[0]==="Some"&&pattern[1]==="("&&
      this.scope.prelude("Some")&&!this.scope.find(["Some"])&&!this.vars.has("Some"),"optional resolution");
    const {path,end}=pathAt(pattern,2),v=this.scope.variant(path);
    const guard=shape(pattern.slice(end),"(_, @id)) if @id.is_local()");
    verify(v&&v.name==="Res"&&v.owner===this.hir.find(["Res"])?.owner&&guard&&!this.vars.has(guard.id)&&!this.scope.find([guard.id]),"tuple variant guard");
    const d=v.owner.source().items.get(v.name)!;
    const choices=variants(d.row.slice(d.row.indexOf("{",d.start)+1,-1));
    const fields=choices.get(v.variant)?.tuple;
    verify(fields&&fields.length===2&&fields[0].join("")==="DefKind"&&fields[1].join("")==="DefId","resolution payload");
    const other=[...choices.keys()].filter(id=>id!==v.variant).map(id=>JSON.stringify(id)).join(" | ");
    verify(other&&(!this.tagged.size||this.tagged.has(v.variant)),"one resolution projection");
    this.types.add("type Res = { readonly tag: "+JSON.stringify(v.variant)+"; readonly v0: unknown; readonly v1: { is_local(): boolean } } | { readonly tag: "+other+" };");
    signature(v.owner.find(["DefId"])?.owner,"pub fn is_local(self)->bool");
    this.runtime.add("matchesSome");
    verify(path.length===4&&path[0]===this.p.module&&path[1]==="def"&&path[2]===v.name&&path[3]===v.variant,"qualified variant");
    this.tagged.set(v.variant,v.variant);
    return "matchesSome("+input.code+", "+path.join(".")+")?.v1.is_local()";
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
        else if(type==="UsePath"&&k==="res")type="PerNS";
        else if(type==="UsePath"&&k==="segments")type="Segments";
        else if(type==="PerNS"&&["type_ns","value_ns","macro_ns"].includes(k)){
          signature(this.hir.find(["PerNS"])?.owner,"pub "+k+":T,");
          type="OptionRes";
        }else if(type==="PathSegment"&&k==="ident")type="Ident";
        else if(type==="Ident"&&["name","span"].includes(k))type=k==="name"?"Symbol":"Span";
        else if(type==="OwnerId"&&k==="def_id"){
          verify(this.usePath,"owner id field");
          type="LocalDefId";
        }
        else if(type==="TyCtxt"&&k==="sess"){
          signature(this.tcx,"pub sess: &'tcx Session,");
          type="Session";
        }
        else throw SyntaxError("unknown field "+code);
        continue;
      }
      const args=parts(c.group("("),true);
      if(type==="Item"&&k==="hir_id"&&!args.length){
        signature(this.hir,"pub fn hir_id(&self)->HirId { HirId::make_owner(self.owner_id.def_id) }");
        verify(this.usePath,"item identity");
        type="HirId";code+="()";
      }else if(type==="TyCtxt"&&args.length===1&&["hir_get_parent_item","hir_node_by_def_id"].includes(k)){
        const map=this.tcx.find(["crate","hir"])?.owner.child("hir")?.child("map"),parent=k==="hir_get_parent_item";
        const input=parent?"HirId":"LocalDefId";
        signature(map,parent?"pub fn hir_get_parent_item(self,hir_id:HirId)->OwnerId":"pub fn hir_node_by_def_id(self,id:LocalDefId)->Node<'tcx>");
        type=parent?"OwnerId":"Node";code+="("+this.expr(args[0],input).code+")";
        this.types.add("interface Node { fn_kind(): object | string | number | null }");
        this.methods.add(k+"(id: "+input+"): "+type+";");
      }else if(type==="Node"&&k==="fn_kind"&&!args.length){
        signature(this.hir,"pub fn fn_kind(self)->Option<FnKind<'hir>>");
        type="OptionFnKind";code+="()";
      }else if(type==="OptionFnKind"&&k==="is_some"&&!args.length){
        type="bool";code=code.slice(0,-8)+" !== null";
      }else if(type==="OwnerId"&&k==="to_def_id"&&!args.length){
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
    if(d.row[d.start+2]===";"&&end===row.length){
      const attr=d.attrs.find(a=>a[0]==="diag"),message=attr&&stringToken(attr[2]);
      verify(!this.output&&attr?.length===4&&message!==undefined&&!/[{}]/.test(message)&&d.attrs.length===2&&this.scope.accessible(b.owner,d.vis),"unit diagnostic");
      this.output="string";this.unit=true;
      return this.literal(path,message);
    }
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
      if(name==="Some"&&c.accept("(")){
        verify(this.scope.prelude("Some")&&!this.scope.find(["Some"])&&!this.vars.has("Some"),"optional element");
        const local=typeName(c.take());
        c.need(")","=");
        const init=c.rest(),dot=outside(init,".");
        verify(dot>0&&shape(init.slice(dot),".segments.first() else {return}"),"first slice element");
        const segments=this.expr(init.slice(0,dot+2),"Segments");
        this.bind(local,"PathSegment");
        return "let "+local+" = "+segments.code+"[0];\nif (!"+local+") return;";
      }
      if(c.accept("=")){
        if(c.peek()==="matches"){
          const test=this.condition(c.rest());this.bind(name,"bool");
          return "let "+name+" = !!("+test+");";
        }
        const value=this.expr(c.rest());
        this.bind(name,value.type);
        return "let "+name+" = "+value.code+";";
      }
      const {path,end}=pathAt(row,1),v=this.scope.variant(path);
      verify(v&&v.owner===this.hir&&v.name==="ItemKind"&&!this.kind,"pattern");
      const item=this.hir.source().items.get(v.name)!;
      verify(item.row.some((t,j)=>t===v.variant&&item.row[j+1]==="("),"tuple variant");
      const pattern=shape(row.slice(end),"(@root::@type { @field: @id, .. }) = @arg.kind else { return }",{arg:this.p.arg});
      if(pattern){
        const b=this.scope.find([pattern.root,pattern.type]);
        verify(b?.owner===this.hir&&b.name==="UseTree"&&b.kind==="struct"&&pattern.field==="prefix","use tree projection");
        const at=item.row.findIndex((t,j)=>t===v.variant&&item.row[j+1]==="(");
        verify(shape(item.row.slice(at+1,groupEnd(item.row,at+1)),"(UseTree<'hir>)"),"item payload");
        signature(this.hir,"pub struct UseTree<'hir> { pub prefix:&'hir UsePath<'hir>,");
        signature(this.hir,"pub type UsePath<'hir> = Path<'hir,PerNS<Option<Res>>>;");
        signature(this.hir,"pub res:R,pub segments:&'hir [PathSegment<'hir>],");
        signature(this.hir.find(["PerNS"])?.owner,"pub struct PerNS<T> {pub value_ns:T,pub type_ns:T,pub macro_ns:T,}");
        signature(this.hir,"pub struct PathSegment<'hir> { pub ident:Ident,");
        signature(this.hir.find(["Ident"])?.owner,"pub name: Symbol, pub span: Span,");
        this.types.add("interface Ident { readonly name:string; readonly span:Span }");
        const ids=this.hir.find(["OwnerId"])?.owner;
        signature(ids,"pub struct HirId { pub owner:OwnerId,pub local_id:ItemLocalId,");
        signature(ids,"pub struct OwnerId { pub def_id:LocalDefId, }");
        signature(ids?.find(["LocalDefId"])?.owner,"pub struct LocalDefId { pub local_def_index:DefIndex, }");
        this.types.add("interface HirId { readonly owner: OwnerId }");
        this.types.add("interface LocalDefId { readonly local_def_index: unknown }");
        this.types.add("interface OwnerId { readonly def_id: LocalDefId }");
        this.types.add("interface UsePath { readonly segments: readonly { ident: Ident }[]; readonly res: { value_ns: Res | null; type_ns: Res | null; macro_ns: Res | null } }");
        this.usePath=true;
        this.kind="hir_id(): HirId; readonly kind: { readonly "+v.variant+": { readonly prefix:UsePath } } | { readonly tag:string }";
        this.bind(pattern.id,"UsePath");
        const kind=this.p.arg+".kind";
        return 'if (!("'+v.variant+'" in '+kind+')) return;\nlet { '+pattern.field+': '+pattern.id+' } = '+kind+'.'+v.variant+';';
      }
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
      if(row[0]==="matches")return this.matches(row.slice(3,-1));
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
    if(row[0]==="!"&&row.length===2)return "!"+this.expr(row.slice(1),"bool").code;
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
    if(this.usePath)verify(this.tagged.size,"unverified use path");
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
interface DefId { readonly index: number${this.macros.size?'; get_attrs(cx: '+(this.qualified?'crate.':'')+context+'["tcx"]): readonly ({tag:0;v0:number|{tag:number}}|{tag:1|2})[];':""} }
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

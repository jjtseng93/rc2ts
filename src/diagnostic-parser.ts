// Additional impls in modules that diagnose malformed syntax. Match
// complete expressions and link each use of a local constructor or
// trait method to its checked declaration and field layout.
import {bind,type Captures} from "./choice-head";
import {implementation,members,msg,record,text} from "./diagnostic-action";
import type {DiagnosticSchema,RecordLayout} from "./diagnostic-schema";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";

const q=JSON.stringify;
const add="impl Subdiagnostic for @name {fn add_to_diag(self,diag:&mut Diag<'_>){";
const head="impl<'@life>Diagnostic<'@life>for @name{#[track_caller]fn into_diag(self,dcx:DiagCtxtHandle<'@life>,level:Level)->Diag<'@life>{";
type Action={b:RecordLayout;ts:string;sub?:boolean;additional?:boolean};
function layout(b:RecordLayout,expected:Record<string,Record<string,string>>){
  need(!b.params.length&&b.payloads.length===Object.keys(expected).length,"invalid syntax diagnostic "+b.name);
  for(const p of b.payloads){
    const fields=expected[p.name];
    need(Object.hasOwn(expected,p.name)&&p.fields.size===Object.keys(fields).length&&
      Object.entries(fields).every(([key,ty])=>p.fields.get(key)?.raw===ty),"invalid "+b.name+"::"+p.name+" layout");
  }
}
function derived(m:DiagnosticSchema,id:string,kind:"struct"|"enum",derive:"Diagnostic"|"Subdiagnostic"){
  const b=m.records.get(id);
  need(b&&b.kind===kind&&b.derive===derive,"missing "+derive+" payload "+id);
  return b;
}
function sub(b:RecordLayout,lines:Row):Action{
  return {b,sub:true,ts:implementation(b,"add_to_diag<$diag>(self: "+b.type+", diag: Diag<$diag>): void",lines)};
}
const variants=["ReservedIdentifier","Keyword","ReservedKeyword","DocComment","MetaVar"];
function description(m:DiagnosticSchema,id:string){
  const b=record(m,{name:[id]},"enum");
  need(b.tupleClass&&b.debug&&b.copy&&b.eq&&m.used.has("Token"),"unverified token description");
  layout(b,{ReservedIdentifier:{},Keyword:{},ReservedKeyword:{},DocComment:{},MetaVar:{_0:"MetaVarKind"}});
  return b;
}
function found(m:DiagnosticSchema,id:string){
  const b=derived(m,id,"enum","Subdiagnostic");
  layout(b,Object.fromEntries([...variants,"Other"].map(k=>[k,{_0:"Span"}])));
  return b;
}
export class ParserActions{
  readonly nested=new Set<string>();
  private readonly required=new Set<string>();
  private readonly implemented=new Set<string>();
  constructor(private readonly model:DiagnosticSchema){}
  finish(){
    for(const id of this.required)need(this.implemented.has(id),"missing local syntax method "+id);
    need(!this.model.privateFields.size,"unverified private diagnostic fields");
  }
  action(row:Row):Action|undefined{
    const m=this.model,s=m.scope;
    const enclosing=bind(row,`impl @name{pub(crate)fn surrounding(s:Span,@a:&'static str,@b:&'static str)->Self{
      @name{@a,@b,@left:s.shrink_to_lo(),@right:s.shrink_to_hi()}
    }}`);
    if(enclosing){
      const a=enclosing,b=derived(m,a.name[0],"struct","Subdiagnostic");
      members(b,a,{a:"&'staticstr",b:"&'staticstr",left:"Span",right:"Span"});
      need(!b.params.length&&a.a[0]!=="s"&&a.b[0]!=="s","invalid surrounding constructor");
      m.privateFields.delete(b.name);
      return {b,additional:true,ts:implementation(b,"surrounding(s: Span, "+a.a+": str, "+a.b+": str): "+b.type,[
        "return { "+a.a+", "+a.b+", "+a.left+": s.shrink_to_lo(), "+a.right+": s.shrink_to_hi() };"])};
    }
    const edition=bind(row,`impl @name{pub(crate)fn new()->Self{
      let edition=LATEST_STABLE_EDITION;
      if rustc_session::utils::was_invoked_from_cargo(){Self::@cargo{edition}}else{Self::@standalone{edition}}
    }}`);
    if(edition){
      const a=edition,b=derived(m,a.name[0],"enum","Subdiagnostic");
      layout(b,{[a.cargo[0]]:{edition:"Edition"},[a.standalone[0]]:{edition:"Edition"}});
      return {b,additional:true,ts:implementation(b,"new(): "+b.type,[
        "let edition = LATEST_STABLE_EDITION;",
        "if (was_invoked_from_cargo()) {",
        "    return { tag: "+b.name+"."+a.cargo+", edition };",
        "} else {",
        "    return { tag: "+b.name+"."+a.standalone+", edition };",
        "}"])};
    }
    const argument=bind(row,`impl IntoDiagArg for @name{fn full_string(self)->DiagArgValue{
      match self{@name::@first=>@@a,@name::@second=>@@b,@name::@third=>@@c,}.full_string()
    }}`);
    if(argument){
      const a=argument,b=record(m,a,"enum");
      need(!b.tagged&&s.primitive("str"),"expected a unit enum");
      layout(b,{[a.first[0]]:{},[a.second[0]]:{},[a.third[0]]:{}});
      definition(s,"IntoDiagArg","trait","rustc_error_messages");
      definition(s,"DiagArgValue","enum","rustc_error_messages");
      m.arguments.add(b.name);m.used.add("DiagArgValue");
      return {b,ts:implementation(b,"full_string(self: "+b.type+"): DiagArgValue",[
        "switch (self) {",
        ...["first","second","third"].map((key,i)=>"    case "+b.name+"."+a[key]+': return { tag: "Str", data: '+q(text(a["abc"[i]]))+" };"),
        "}"])};
    }
    const short=bind(row,add+`diag.span_label(self.@span,msg!(@@label));
      diag.span_suggestion_short(self.@span.shrink_to_hi(),msg!(@@suggest),@@code,Applicability::MachineApplicable,);
    }}`);
    if(short){
      const a=short,b=record(m,a,"struct");
      members(b,a,{span:"Span"});
      definition(s,"Applicability","enum","rustc_lint_defs");
      signature(definition(s,"Diag","struct","rustc_errors::diagnostic"),`pub fn span_suggestion_short(
        &mut self,sp:Span,msg:impl Into<DiagMessage>,suggestion:impl ToString,applicability:Applicability,
      )->&mut Self{self.span_suggestion_with_style(sp,msg,suggestion,applicability,SuggestionStyle::HideCodeInline,);self}`);
      return sub(b,["diag.span_label(self."+a.span+", "+msg(a.label)+");",
        "diag.span_suggestion_with_style(self."+a.span+".shrink_to_hi(), "+msg(a.suggest)+", "+q(text(a.code))+
        ', "MachineApplicable", "HideCodeInline");']);
    }
    const deref=bind(row,add+`let Self{field,before,after}=self;let mut parts=Vec::new();
      if let Some((span,field))=field{parts.push((span,format!("{field}: ")));}
      parts.push((before,@@before.into()));parts.push((after,@@after.into()));
      diag.multipart_suggestion(@@message,parts,Applicability::MaybeIncorrect,);
    }}`);
    if(deref){
      const a=deref,b=record(m,a,"struct");
      layout(b,{[b.name]:{field:"Option<(Span,Ident)>",before:"Span",after:"Span"}});
      need(s.prelude("Some")&&s.prelude("format"),"unverified identifier format");
      definition(s,"Applicability","enum","rustc_lint_defs");
      return sub(b,[
        "let field = self.field, before = self.before, after = self.after;",
        "let parts: {span: Span; snippet: string}[] = [];",
        "if (field !== null) {",
        "    const span = field.first, ident = field.second;",
        '    parts.push({ span, snippet: ident.to_string() + ": " });',
        "}",
        "parts.push({ span: before, snippet: "+q(text(a.before))+" });",
        "parts.push({ span: after, snippet: "+q(text(a.after))+" });",
        "diag.multipart_suggestion("+q(text(a.message))+', parts, "MaybeIncorrect");']);
    }
    return this.unicode(row)??this.token(row);
  }
  private unicode(row:Row):Action|undefined{
    const m=this.model,s=m.scope;
    const labels=bind(row,add+'for (c,span) in self.@spans{diag.span_label(span,format!("{c:?}"));}}}');
    if(labels){
      const a=labels,b=record(m,a,"struct");
      need(s.prelude("format"),"unverified character format");
      members(b,a,{spans:"Vec<(char,Span)>"});
      return sub(b,["for (const item of self."+a.spans+") {",
        "    const c = item.first, span = item.second;","    diag.span_label(span, debug_char(c));","}"]);
    }
    const a=bind(row,add+`match self{
      @name::@escape{spans}=>{
        diag.multipart_suggestion_with_style(msg!(@@remove),spans.iter().map(|(_,span)|(*span,"".to_string())).collect(),
          Applicability::MachineApplicable,SuggestionStyle::HideCodeAlways,);
        diag.multipart_suggestion(msg!(@@keep),spans.into_iter().map(|(c,span)|{
          let c=format!("{c:?}");(span,c[1..c.len()-1].to_string())
        }).collect(),Applicability::MachineApplicable,);
      }
      @name::@note{spans,is_doc_comment}=>{
        diag.arg(@@key,spans.into_iter().map(|(c,_)|format!("{c:?}")).collect::<Vec<String>>().join(", "),);
        diag.note(msg!(@@message));
        if is_doc_comment{diag.note(msg!(@@doc));}else{diag.note(msg!(@@literal));}
      }
    }}}`);
    if(!a)return;
    const b=record(m,a,"enum");
    need(s.prelude("format")&&s.prelude("String")&&s.prelude("Vec")&&b.tagged,"unverified character escaping");
    definition(s,"Applicability","enum","rustc_lint_defs");
    definition(s,"SuggestionStyle","enum","rustc_errors");
    layout(b,{[a.escape[0]]:{spans:"Vec<(char,Span)>"},[a.note[0]]:{spans:"Vec<(char,Span)>",is_doc_comment:"bool"}});
    return sub(b,[
      "switch (self.tag) {",
      "    case "+b.name+"."+a.escape+": {",
      "        const { spans } = self;",
      "        diag.multipart_suggestion_with_style("+msg(a.remove)+",",
      '            spans.map(item => ({span: item.second, snippet: ""})), "MachineApplicable", "HideCodeAlways");',
      "        diag.multipart_suggestion("+msg(a.keep)+", spans.map(item => {",
      "            const c = item.first, span = item.second;",
      "            const quoted = debug_char(c);",
      "            return { span, snippet: quoted.slice(1, quoted.length - 1) };",
      '        }), "MachineApplicable");',
      "        return;",
      "    }",
      "    case "+b.name+"."+a.note+": {",
      "        const { spans, is_doc_comment } = self;",
      "        diag.arg("+q(text(a.key))+', spans.map(item => debug_char(item.first)).join(", "));',
      "        diag.note("+msg(a.message)+");",
      "        if (is_doc_comment) {",
      "            diag.note("+msg(a.doc)+");",
      "        } else {",
      "            diag.note("+msg(a.literal)+");",
      "        }",
      "        return;",
      "    }","}"]);
  }
  private token(row:Row):Action|undefined{
    const m=this.model,s=m.scope;
    if(!m.used.has("Token"))return;
    need(s.prelude("Some")&&s.prelude("None"),"shadowed token options");
    const from=bind(row,`impl @name{pub(super)fn from_token(token:&Token)->Option<Self>{
      match token.kind{
        _ if token.is_special_ident()=>Some(@name::ReservedIdentifier),
        _ if token.is_used_keyword()=>Some(@name::Keyword),
        _ if token.is_unused_keyword()=>Some(@name::ReservedKeyword),
        token::DocComment(..)=>Some(@name::DocComment),
        token::OpenInvisible(InvisibleOrigin::MetaVar(kind))=>{Some(@name::MetaVar(kind))}
        _=>None,
      }
    }}`);
    if(from){
      const b=description(m,from.name[0]),t=b.name+".";
      this.implemented.add(b.name+"_from_token");
      return {b,ts:implementation(b,"from_token(input: Token): Option<"+b.type+">",[
        "const kind = input.kind;",
        "if (input.is_special_ident()) return { tag: "+t+"ReservedIdentifier };",
        "if (input.is_used_keyword()) return { tag: "+t+"Keyword };",
        "if (input.is_unused_keyword()) return { tag: "+t+"ReservedKeyword };",
        "if (kind instanceof DocToken) return { tag: "+t+"DocComment };",
        "if (kind instanceof InvisibleToken && kind.tag === token.OpenInvisible && kind.origin.tag === InvisibleOrigin.MetaVar) {",
        "    return new "+b.tupleClass+"("+t+"MetaVar, kind.origin.kind);",
        "}",
        "return null;"])};
    }
    const ctor=bind(row,`impl @name{pub(crate)fn new(token_descr:Option<@desc>,span:Span)->Self{
      (match token_descr{
        Some(@desc::ReservedIdentifier)=>{@name::ReservedIdentifier}
        Some(@desc::Keyword)=>@name::Keyword,
        Some(@desc::ReservedKeyword)=>@name::ReservedKeyword,
        Some(@desc::DocComment)=>@name::DocComment,
        Some(@desc::MetaVar(_))=>@name::MetaVar,
        None=>@name::Other,
      })(span)
    }}`);
    if(ctor){
      const b=found(m,ctor.name[0]),d=description(m,ctor.desc[0]);
      this.implemented.add(b.name+"_new");
      return {b,additional:true,ts:implementation(b,"new(token_descr: Option<"+d.type+">, span: Span): "+b.type,[
        "switch (token_descr?.tag) {",
        ...variants.map(v=>"    case "+d.name+"."+v+": return { tag: "+b.name+"."+v+", _0: span };"),
        "    case undefined: return { tag: "+b.name+".Other, _0: span };",
        "}"])};
    }
    const orig=bind(row,`impl @name{pub(crate)fn new(span:Span,orig_token:Token)->Self{
      let token=pprust::token_to_string(&orig_token);
      match @desc::from_token(&orig_token){
        Some(@desc::ReservedIdentifier)=>Self::ReservedIdentifier{span,token},
        Some(@desc::Keyword)=>Self::Keyword{span,token},
        Some(@desc::ReservedKeyword)=>Self::ReservedKeyword{span,token},
        Some(@desc::DocComment)=>Self::DocComment{span,token},
        Some(@desc::MetaVar(_))=>Self::MetaVar{span},
        None=>Self::Other{span,token},
      }
    }}`);
    if(orig){
      const b=derived(m,orig.name[0],"enum","Diagnostic"),d=description(m,orig.desc[0]);
      const names:Record<string,Record<string,string>>={};
      for(const v of [...variants,"Other"])names[v]=v==="MetaVar"?{span:"Span"}:{span:"Span",token:"Cow<'static,str>"};
      layout(b,names);
      this.required.add(d.name+"_from_token");
      return {b,additional:true,ts:implementation(b,"new(span: Span, orig_token: Token): "+b.type,[
        "let token = token_to_string(orig_token);",
        "switch ("+d.name+"_from_token(orig_token)?.tag) {",
        ...variants.map(v=>"    case "+d.name+"."+v+": return { tag: "+b.name+"."+v+", span"+(v==="MetaVar"?"":", token")+" };"),
        "    case undefined: return { tag: "+b.name+".Other, span, token };",
        "}"])};
    }
    const a=bind(row,head+`let token_descr=@desc::from_token(&self.token);
      let mut add_token=true;
      let mut diag=Diag::new(dcx,level,match token_descr{
        Some(@desc::ReservedIdentifier)=>{msg!(@@reserved)}
        Some(@desc::Keyword)=>{msg!(@@keyword)}
        Some(@desc::ReservedKeyword)=>{msg!(@@future)}
        Some(@desc::DocComment)=>{msg!(@@doc)}
        Some(@desc::MetaVar(_))=>{add_token=false;msg!(@@meta)}
        None=>msg!(@@other),
      },);
      diag.span(self.span);
      if add_token{diag.arg("token",pprust::token_to_string(&self.token));}
      @@@extra diag
    }}`);
    if(!a)return;
    const b=record(m,a,"struct"),d=description(m,a.desc[0]),life="$"+a.life[0];
    this.required.add(d.name+"_from_token");
    const labels=bind(a.extra,`if let Some(sugg)=self.@raw{sugg.add_to_diag(&mut diag);}
      @found::new(token_descr,self.span).add_to_diag(&mut diag);
      if let Some(sugg)=self.@comma{sugg.add_to_diag(&mut diag);}
      if let Some(help)=self.@number{help.add_to_diag(&mut diag);}`);
    const expected:Record<string,string>={span:"Span",token:"Token"},extra:Row=[];
    const call=(names:Captures,key:string,optional:boolean)=>{
      const id=names[key][0],field=b.payloads[0].fields.get(id);
      need(field&&!Object.hasOwn(expected,id)&&field.wrapper===(optional?"Option":undefined),"invalid token subdiagnostic");
      const name=field.inner,method=name+"_add_to_diag";
      const child=m.records.get(name);
      need(child?.derive==="Subdiagnostic"&&!child.params.length,"unresolved token subdiagnostic");
      this.nested.add(method);expected[id]=field.raw;
      if(optional)extra.push("if (self."+id+" !== null) {","    "+method+"(self."+id+", diag);","}");
      else extra.push(method+"(self."+id+", diag);");
    };
    if(labels){
      const f=found(m,labels.found[0]);
      call(labels,"raw",true);
      this.required.add(f.name+"_new");
      this.nested.add(f.name+"_add_to_diag");
      extra.push(f.name+"_add_to_diag("+f.name+"_new(token_descr, self.span), diag);");
      call(labels,"comma",true);call(labels,"number",true);
    }else{
      const semi=bind(a.extra,`if let Some(unexpected_token_label)=self.@label{
        diag.span_label(unexpected_token_label,msg!(@@unexpected));
      }
      self.@suggestion.add_to_diag(&mut diag);`);
      need(semi&&!Object.hasOwn(expected,semi.label[0]),"unsupported token recovery");
      expected[semi.label[0]]="Option<Span>";
      extra.push("if (self."+semi.label+" !== null) {","    diag.span_label(self."+semi.label+", "+msg(semi.unexpected)+");","}");
      call(semi,"suggestion",false);
    }
    layout(b,{[b.name]:expected});
    const names=["reserved","keyword","future","doc","meta"];
    return {b,ts:implementation(b,"into_diag<"+life+">(self: "+b.type+", dcx: DiagCtxtHandle<"+life+">, level: Level, at: Loc): Diag<"+life+">",[
      "let token_descr = "+d.name+"_from_token(self.token);",
      "let add_token = true;",
      "let diag = Diag.new(dcx, level, (() => {",
      "    switch (token_descr?.tag) {",
      ...variants.map((v,i)=>"        case "+d.name+"."+v+": "+(v==="MetaVar"?"add_token = false; ":"")+"return "+msg(a[names[i]])+";"),
      "        case undefined: return "+msg(a.other)+";",
      "    }",
      "})(), at);",
      "diag.deref_mut().span = MultiSpan.from_span(self.span);",
      "if (add_token) {",
      '    diag.arg("token", token_to_string(self.token));',
      "}",...extra,"return diag;"])};
  }
}

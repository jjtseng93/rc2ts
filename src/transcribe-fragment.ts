import {resolve} from "node:path";
import {item,parts,top,matchArms} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(value:unknown,t:Tokens):asserts value {
  if(!value)throw SyntaxError("不支援的巨集展開語法 "+t.slice(0,48).join(" "));
}
function type(t:Tokens){
  return t.filter((v,i)=>v!=="&" && v!=="mut" && v!=="'" && t[i-1]!=="'").join("").replaceAll("::",".")
    .replace(/TranscrCtx<.*>/,"TranscrCtx")
    .replace("[mbe.TokenTree]","mbe.TokenTree[]").replace("[(usize,usize)]","Repeats")
    .replace("()","void");
}
function args(t:Tokens) {
  const open=top(t,"("),end=groupEnd(t,open);
  const args:string[]=[];
  for(let i=open+1;i<end-1;){
    const name=t[i]==="mut"?++i:i;
    check(t[name+1]===":",t.slice(i));
    let depth=0;
    i+=2;
    for(;i<end-1;i++){
      if(t[i]==="[" || t[i]==="("){i=groupEnd(t,i)-1;continue;}
      if(t[i]==="<")depth++;
      if(t[i]===">")depth--;
      if(t[i]==="," && !depth)break;
    }
    args.push(t[name]+": "+type(t.slice(name+2,i)));
    i++;
  }
  return args.join(", ");
}
function expr(t:Tokens){
  return t.join("").replaceAll("&mut","").replaceAll("&","").replaceAll("*","").replaceAll("::",".")
    .replaceAll("?", "").replaceAll(/,(?![)])/g,", ").replaceAll(",)",")");
}
function frames(t:Tokens,source:string[]) {
  const ctx=item(t,"struct","TranscrCtx"),frame=item(t,"struct","Frame"),kind=item(t,"enum","FrameKind");
  const impl=item(t,"impl","Frame"),iter=item(t,"impl","Iterator"),next=item(iter.body,"fn","next");
  check(iter.head.includes("Frame") && next.body.join("")==="letres=self.tts.get(self.idx);self.idx+=1;res",next.body);
  source.push(...[ctx,frame,kind,impl,iter].map(x=>x.tokens.join(" ")));
  const fields=ctx.body.join("").match(/^(psess:.*?),(interp:.*?>),(marker:Marker),(stack:SmallVec<.*?>\]\s*>|stack:SmallVec<.*?]>),(repeats:Vec<.*?>),(result:Vec<TokenTree>),(result_stack:Vec<Vec<TokenTree>>),$/);
  check(fields,ctx.body);
  const out=["interface TranscrCtx {",...fields.slice(1).map(f=>"    "+f.replace(":",
    ": ").replace(/&'\w+ /g,"").replace("&'psess","").replace("&'itp","").replace(/SmallVec<.*>/,"SmallVec<Frame>").replace("Vec<(usize,usize)>","Repeats").replace("Vec<Vec<TokenTree>>","Results").replace(",NamedMatch",", NamedMatch")+","),
    "}","","class Frame {","    constructor(public tts: mbe.TokenTree[], public idx: usize, public kind: FrameKind) {}"];
  for(const name of ["new_delimited","new_sequence"]){
    const f=item(impl.body,"fn",name);
    const m=f.body.join("").match(/^Frame\{tts:&src.tts,idx:(\d+),kind:FrameKind::(\w+)\{(.+?)\},?\}$/);
    check(m,f.body);
    const values=m[3].split(",").filter(Boolean).map(x=>x.split(":").pop());
    out.push("    static "+name+"("+args(f.head)+"): Frame {","        return new Frame(src.tts, "+m[1]+", FrameKind."+m[2]+"("+values.join(", ")+"));","    }");
  }
  out.push("    next(): Option<mbe.TokenTree> {","        let self = this;","        let res = self.tts.at(self.idx);","        self.idx += 1;","        return res ?? None;","    }","}","");
  check(kind.body.join("")==="Delimited{delim:Delimiter,span:DelimSpan,spacing:DelimSpacing},Sequence{sep:Option<Token>,kleene_op:KleeneOp},",kind.body);
  return out;
}
function main(t:Tokens,source:string[]){
  const f=item(t,"fn","transcribe"),b=f.body;
  const loop=top(b,"loop"),match=top(b,"match",loop+2),start=top(b,"{",match),end=groupEnd(b,start);
  const prefix=b.slice(0,start+1);
  const init=prefix.join("").match(/stack:smallvec!\[Frame::new_delimited\(src,src_span,DelimSpacing::new\(Spacing::(\w+),Spacing::(\w+)\)\)\]/);
  const delimit=prefix.join("").match(/ifdelim==Delimiter::(\w+)\{spacing.close=Spacing::(\w+);/);
  const sep=prefix.join("").match(/TokenTree::Token\(\*sep,Spacing::(\w+)\)/);
  check(init && delimit && sep && prefix.join("").includes("tscx.stack.last_mut().unwrap().next()") && prefix.join("").includes("tscx.result=tscx.result_stack.pop().unwrap();tscx.result.push(tree);"),prefix);
  const selected=[...f.head,"{",...prefix];
  const out=[`export function transcribe(${args(f.head)}): PResult<TokenStream> {
    if (!src.tts.length) {
        return Ok(TokenStream.default());
    }
    let tscx: TranscrCtx = {
        psess,
        interp,
        marker: new Marker(expand_id, transparency),
        repeats: new Repeats(),
        stack: smallvec(Frame.new_delimited(src, src_span, DelimSpacing.new(Spacing.${init[1]}, Spacing.${init[2]}))),
        result: Vec.new(),
        result_stack: new Results(),
    };
    while (true) {
        let tree = tscx.stack.last_mut().unwrap().next();
        if (!tree) {
            let frame = tscx.stack.last_mut().unwrap();
            if (frame.kind.tag === "Sequence") {
                let sep = frame.kind.sep;
                let repeat = tscx.repeats.last_mut().unwrap();
                repeat.idx += 1;
                if (repeat.idx < repeat.len) {
                    frame.idx = 0;
                    if (sep) {
                        tscx.result.push(TokenTree.Token(sep, Spacing.${sep[1]}));
                    }
                    continue;
                }
            }
            let kind = tscx.stack.pop().unwrap().kind;
            if (kind.tag === "Sequence") {
                tscx.repeats.pop();
            } else {
                const { delim, span } = kind;
                let spacing = kind.spacing;
                if (delim === Delimiter.${delimit[1]}) {
                    spacing = DelimSpacing.new(spacing.open, Spacing.${delimit[2]});
                }
                if (tscx.result_stack.is_empty()) {
                    return Ok(TokenStream.new(tscx.result));
                }
                let tree = TokenTree.Delimited(span, spacing, delim, TokenStream.new(tscx.result));
                tscx.result = tscx.result_stack.pop().unwrap();
                tscx.result.push(tree);
            }
            continue;
        }
        switch (tree.tag) {`];
  for(const {pattern,value,tokens} of matchArms(b.slice(start+1,end-1))){
    const variant=pattern[pattern.indexOf("TokenTree")+2];
    if(variant==="MetaVarExpr")continue;
    const body=value.slice(1,-1);
    out.push('            case "'+variant+'": {');
    let lines:string[];
    if(variant==="Sequence" || variant==="MetaVar"){
      selected.push(...tokens);
      lines=[variant==="Sequence"?"let seq = tree, seq_rep = tree.seq;":"let {span: sp, ident: original_ident} = tree;",expr(body)];
    }else if(variant==="Delimited"){
      selected.push(...tokens);
      const stmts=parts(body,";");
      check(stmts[3].join("")==="tscx.result_stack.push(mem::take(&muttscx.result))",body);
      lines=["let {dspan: span, spacing, delimited} = tree;","assertSpan(span);",...stmts.slice(0,3).map(s=>expr(s)+";"),"tscx.result_stack.push(tscx.result);","tscx.result = Vec.new();"];
    }else if(variant==="Token"){
      const cut=top(body,"if"),after=groupEnd(body,top(body,"{",cut));
      const keep=[...body.slice(0,cut),...body.slice(after)];
      selected.push(...pattern,"=>","{",...keep,"}");
      lines=["let {token} = tree;",...parts(keep,";").map(s=>expr(s).replace("lettt=","let tt = ")+";")];
    }else{
      check(variant==="MetaVarDecl" && value[0]==="panic",pattern);
      selected.push(...tokens);
      lines=["throw Error("+value[3]+");"];
    }
    if(variant!=="MetaVarDecl")lines.push("break;");
    out.push(...lines.map(l=>"                "+l),"            }");
  }
  source.push([...selected,...b.slice(end-1),"}"].join(" "));
  return [...out,"        }","    }","}",""];
}

function sequence(t:Tokens,source:string[]){
  const f=item(t,"fn","transcribe_sequence"),b=f.body;
  const match=top(b,"match"),start=top(b,"{",match),end=groupEnd(b,start);
  const [empty,conflict,repeat]=matchArms(b.slice(start+1,end-1));
  const cond=repeat.value.join("").match(/iflen==0\{ifseq.kleene.op==KleeneOp::(\w+)/);
  const push=top(repeat.value,"else",top(repeat.value,"if",1));
  check(cond && empty.pattern.at(-1)==="Unconstrained" && conflict.pattern.includes("Contradiction") &&
    repeat.value[push+1]==="{" && repeat.value.slice(push+2,-2).join("").startsWith("tscx.repeats.push((0,len));"),repeat.value);
  const call=parts(repeat.value.slice(push+2,-2),";")[1];
  const constraint=expr(b.slice(match+1,start));
  source.push([...f.head,"{",...b.slice(0,start+1),...empty.pattern,"=>","{","}",...conflict.tokens,...repeat.tokens,...b.slice(end-1),"}"].join(" "));
  return [`function transcribe_sequence(${args(f.head)}): PResult<void> {
    let dcx = tscx.psess.dcx();
    let size = ${constraint};
    if (size === LockstepIterSize_Unconstrained) throw SyntaxError("no repeating variable");
    if (seq.tag !== "Sequence") throw Error();
    let sp = seq.dspan;
    if (size.msg) throw dcx.create_err(MetaVarsDifSeqMatchers({span: sp.entire(), msg: size.msg}));
    let len = size.len;
    if (len === 0) {
        if (seq.seq.kleene.op === KleeneOp.${cond[1]}) {
            throw dcx.create_err(MustRepeatOnce({span: sp.entire()}));
        }
    } else {
        tscx.repeats.push(new Repeat(0, len));
        ${expr(call).replaceAll("seq.","seq_rep.")};
    }
}`,""];
}
function metavar(t:Tokens,source:string[]){
  const f=item(t,"fn","transcribe_metavar"),b=f.body,lookup=top(b,"lookup_cur_matched");
  const elseAt=top(b,"else",lookup),fallback=b.slice(elseAt+2,groupEnd(b,elseAt+1)-1);
  check(b.join("").includes("letident=MacroRulesNormalizedIdent::new(original_ident);") && b.join("").includes("letMatchedSingle(pnr)=cur_matchedelse") && fallback.includes("from_ast_ident"),b);
  source.push(f.tokens.join(" "));
  const p=item(t,"fn","transcribe_pnr"),at=top(p.body,"match"),open=top(p.body,"{",at),end=groupEnd(p.body,open);
  const first=matchArms(p.body.slice(open+1,end-1))[0];
  check(first.pattern.join("")==="ParseNtResult::Tt(tt)" && first.value.includes("maybe_use_metavar_location") && p.body.slice(end).join("")===";tscx.result.push(tt);Ok(())",first.pattern);
  source.push([...p.head,"{",...p.body.slice(at-3,open+1),...first.tokens,"}",...p.body.slice(end),"}"].join(" "));
  return [`function transcribe_metavar(${args(f.head)}): PResult<void> {
    let dcx = tscx.psess.dcx();
    let ident = MacroRulesNormalizedIdent.new(original_ident);
    let cur_matched = ${expr(b.slice(lookup,elseAt))};
    if (!cur_matched) {
${parts(fallback,";").slice(0,-1).map(x=>"        "+expr(x).replace("Token.from_ast_ident","from_ast_ident")+";").join("\n")}
        return;
    }
    let pnr = cur_matched.nt;
    if (!pnr) throw dcx.create_err(MacroVarStillRepeating({span: sp, ident}));
    ${expr(b.slice(top(b,";",groupEnd(b,top(b,"{",top(b,"MatchedSingle"))))+1))};
}

function transcribe_pnr(${args(p.head)}): PResult<void> {
    let tt = ${expr(first.value.slice(1,-1)).replace(", tt,",", pnr,")};
    tscx.result.push(tt);
}`,""];
}
function sizes(t:Tokens,source:string[]){
  const lookup=item(t,"fn","lookup_cur_matched"),def=item(t,"enum","LockstepIterSize"),impl=item(t,"impl","LockstepIterSize");
  const f=item(t,"fn","lockstep_iter_size"),start=top(f.body,"{"),end=groupEnd(f.body,start);
  const arms=matchArms(f.body.slice(start+1,end-1)).filter(a=>!a.pattern.includes("MetaVarExpr"));
  check(lookup.body.join("").includes("MatchedSeq(ads)=>matched=ads.get(idx).unwrap()") &&
    def.body.join("")==="Unconstrained,Constraint(usize,MacroRulesNormalizedIdent),Contradiction(String)," &&
    impl.body.join("").includes("ifl_len==r_len=>self") && arms.length===4,impl.body);
  const message=impl.body.find(x=>x.startsWith('"'));
  check(message,impl.body);
  source.push(...[lookup,def,impl].map(m=>m.tokens.join(" ")),[...f.head,"{",...f.body.slice(0,start+1),...arms.flatMap(a=>a.tokens),"}","}"].join(" "));
  const folds=arms.slice(0,2).map(({pattern,value})=>{
    const field=pattern.at(-2);
    check(field && value.join("").includes(field+".tts.iter().fold(LockstepIterSize::Unconstrained,|size,tt|{size.with(lockstep_iter_size(tt,interpolations,repeats))})"),value);
    return `        case "${pattern[2]}": {
            let ${field} = tree.${field};
            let size = LockstepIterSize_Unconstrained;
            for (let tt of ${field}.tts) {
                size = size.with(lockstep_iter_size(tt, interpolations, repeats));
            }
            return size;
        }`;
  });
  return [`function lookup_cur_matched(${args(lookup.head)}): Option<NamedMatch> {
    let matched = interpolations.get(ident);
    if (!matched) return None;
    for (let {idx} of repeats.iter()) {
        if (!matched.seq) break;
        let ads: NamedMatch[] = matched.seq;
        matched = ads.at(idx);
        if (!(matched instanceof NamedMatch)) throw Error();
    }
    return matched;
}

class LockstepIterSize extends Size {
    with(other: LockstepIterSize): LockstepIterSize {
        let self = this;
        if (self === LockstepIterSize_Unconstrained) return other;
        if (self.msg) return self;
        let { len: l_len, id: l_id } = self;
        if (other === LockstepIterSize_Unconstrained) return self;
        if (other.msg) return other;
        let { len: r_len, id: r_id } = other;
        if (l_len === r_len) return self;
        let msg = format(${message}, l_id, l_len, pluralize(l_len), r_id, r_len, pluralize(r_len));
        return LockstepIterSize.Contradiction(msg);
    }
}

const LockstepIterSize_Unconstrained = new LockstepIterSize(0, "", "");

function lockstep_iter_size(${args(f.head)}): LockstepIterSize {
    switch (tree.tag) {
${folds.join("\n")}
        case "MetaVar":
        case "MetaVarDecl": {
            let name = MacroRulesNormalizedIdent.new(tree.tag === "MetaVar" ? tree.ident : tree.decl.name);
            let matched = lookup_cur_matched(name, interpolations, repeats);
            if (matched && matched.seq) {
                let ads = matched.seq;
                return LockstepIterSize.Constraint(ads.length, name);
            }
            return LockstepIterSize_Unconstrained;
        }
        case "Token": return LockstepIterSize_Unconstrained;
    }
}`,""];
}

export async function transcribeFragment(input?:string){
  const path="rustc_expand/src/mbe/transcribe",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["self","Delimiter","Token","DelimSpacing","DelimSpan","Spacing","TokenStream","TokenTree","FxHashMap","PResult","pluralize","ParseNtResult","ParseSess","LocalExpnId","Transparency","Ident","MacroRulesNormalizedIdent","Span","SmallVec","smallvec","MacroVarStillRepeating","MetaVarsDifSeqMatchers","MustRepeatOnce","NamedMatch","KleeneOp"]);
  const out=['import { token, Delimiter, Token, DelimSpacing, DelimSpan, Spacing, TokenStream, TokenTree, FxHashMap, PResult, pluralize, ParseNtResult, ParseSess, LocalExpnId, Transparency, Ident, MacroRulesNormalizedIdent, Span, SmallVec, Results, Repeats, smallvec, MacroVarStillRepeating, MetaVarsDifSeqMatchers, MustRepeatOnce, NamedMatch, assertSpan, Size, FrameKind, Marker, Vec, usize, Option, None, Ok, Repeat, format, from_ast_ident, maybe_use_metavar_location } from "'+modulePath(target,resolve(import.meta.dir,"transcribe"))+'";',
    'import * as mbe from "../mbe.partial";','import { KleeneOp } from "../mbe.partial";',"",
    ...frames(t,source),...main(t,source),...sequence(t,source),...metavar(t,source),...sizes(t,source)];
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main){
  const {target,ts,report}=await transcribeFragment();
  console.log(report);
  await Bun.write(target,ts);
}

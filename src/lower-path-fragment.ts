import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {rustTokens,groupEnd} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

function check(ok:unknown,t:string[]):asserts ok {
  if(!ok)throw SyntaxError("不支援的 HIR path "+t.slice(0,40).join(" "));
}
function signature(fn:ReturnType<typeof item>){
  const start=top(fn.head,"("),end=groupEnd(fn.head,start);
  const args=parts(fn.head.slice(start+1,end-1));
  check(args.shift()?.join("")==="&mutself" && fn.head[end]==="->",fn.head);
  const ty=(p:string[])=>p.join("").replaceAll("&","").replace("Box<QSelf>","QSelf")
    .replace("ast::","").replace("hir::","hir.").replace("'hir","hir").replace("Arc<[Symbol]>","readonly Symbol[]");
  return fn.head[start-1]+"("+args.map(p=>p[0]+": "+ty(p.slice(2))).join(", ")+"): "+ty(fn.head.slice(end+1));
}

// Select the non-projected, non-generic path through the upstream methods.
export async function lowerPathFragment(input?:string){
  const path="rustc_ast_lowering/src/path",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),impl=item(t,"impl","LoweringContext");
  const source=macroUses(t,["Res","PartialRes","Span","Symbol","AllowReturnTypeNotation","GenericArgsMode","ImplTraitContext","LoweringContext","ParamMode"]);
  const q=item(impl.body,"fn","lower_qpath"),s=item(impl.body,"fn","lower_path_segment");
  const a=q.body,b=s.body;
  function between(t:string[],start:string,end:string){
    const i=t.indexOf(start),j=t.indexOf(end,i+1);
    check(i>=0 && j>i,t);
    return t.slice(i,j);
  }
  const resolution=between(a,"partial_res","if");
  const pathStart=between(a,"path_span_lo","|");
  const done=a.indexOf("unresolved_segments",a.indexOf("lower_path_segment"));
  const simple=a.slice(done-1,groupEnd(a,a.indexOf("{",done)));
  check(resolution.join("")==="partial_res=self.get_partial_res(id).unwrap_or_else(||PartialRes::new(Res::Err));letbase_res=partial_res.base_res();letunresolved_segments=partial_res.unresolved_segments();letmutres=self.lower_res(base_res);",resolution);
  check(pathStart.join("")==="path_span_lo=p.span.shrink_to_lo();letproj_start=p.segments.len()-unresolved_segments;letpath=self.arena.alloc(hir::Path{res,segments:self.arena.alloc_from_iter(p.segments[..proj_start].iter().enumerate().map(",pathStart);
  check(simple.join("")==="ifunresolved_segments==0{returnhir::QPath::Resolved(qself,path);}",simple);
  const pipe=a.indexOf("|",a.indexOf("path_span_lo"));
  const closure=a.slice(pipe,a.indexOf("let",pipe));
  check(closure.join("")==="|(i,segment)|{",closure);
  const mode=a.slice(a.indexOf("generic_args_mode")-1,a.indexOf("lower_path_segment")-2);
  const segcall=a.slice(a.indexOf("lower_path_segment")-2,a.indexOf("lower_path_segment")+1);
  const tail=a.slice(a.indexOf("lower_path_segment")+1,a.indexOf("if",a.indexOf("lower_path_segment")));
  check(tail.join("")==="(p.span,segment,param_mode,generic_args_mode,itctx(i),bound_modifier_allowed_features.clone(),)},)),span:self.lower_span(p.segments[..proj_start].last().map_or(path_span_lo,|segment|path_span_lo.to(segment.span())),),});",tail);
  const ids=b.slice(b.indexOf("res")-1,b.indexOf("generic_args")-3);
  const end=b.slice(b.lastIndexOf("hir"));
  const infer=b.slice(b.lastIndexOf("param_mode"),b.lastIndexOf("param_mode")+5);
  check(ids.join("")==="letres=self.expect_full_res(segment.id);lethir_id=self.lower_node_id(segment.id);",ids);
  check(infer.join("")==="param_mode==ParamMode::Optional",infer);
  const delegation=end.at(-3);
  check((delegation==="true" || delegation==="false") && end.join("")==="hir::PathSegment{ident:self.lower_ident(segment.ident),hir_id,res:self.lower_res(res),infer_args,args:ifgeneric_args.is_empty()&&generic_args.span.is_empty(){None}else{Some(generic_args.into_generic_args(self))},delegation_child_segment:"+delegation+",}",end);
  const fallback=mode.slice(mode.lastIndexOf("Res"));
  check(fallback.join("")==="Res::Err=>GenericArgsMode::Silence,_=>GenericArgsMode::Err,};",fallback);
  const prefix=b.slice(b.indexOf("generic_args")-3,b.indexOf("generic_args")+4);
  check(prefix.join("")==="let(mutgeneric_args,infer_args)",prefix);
  source.push([...impl.head,"{",...q.head,"{","let",...resolution,"let",...pathStart,...closure,...mode.slice(0,6),...fallback,...segcall,...tail,...simple,"}",
    ...s.head,"{",...ids,prefix[0],prefix[5],"=",...infer,";",...end.slice(0,end.indexOf("if")),"None",...end.slice(-6),"} }"].join(" "));
  const ts=`import { Failure, hir, Res, PartialRes, Span, Symbol, NodeId, Option, None, QSelf, Path, PathSegment, AllowReturnTypeNotation, GenericArgsMode, ImplTraitContext, TraitBoundModifiers, ParamMode } from "${modulePath(target,resolve(import.meta.dir,"lowering"))}";
import { LoweringContext as Base } from "./lib.partial";

export class LoweringContext<hir> extends Base<hir> {
    ${signature(q)} {
        let self = this;
        if (qself || modifiers) throw SyntaxError();
        let partial_res = self.get_partial_res(id) ?? new PartialRes(Res.Err);
        let base_res = partial_res.base_res();
        let unresolved_segments = partial_res.unresolved_segments();
        let res = self.lower_res(base_res);
        let path_span_lo = Span.shrink_to_lo(p.span);
        let proj_start = p.segments.length - unresolved_segments;
        let path = self.arena.alloc({
            res,
            segments: self.arena.alloc_from_iter_segments(p.segments.slice(0, proj_start).map(
                segment => {
                    let generic_args_mode = base_res instanceof Failure ? GenericArgsMode.Silence : GenericArgsMode.Err;
                    return self.lower_path_segment(
                        p.span, segment, param_mode, generic_args_mode, itctx, None,
                    );
                },
            )),
            span: self.lower_span(proj_start ? Span.to(path_span_lo, p.segments[proj_start - 1].ident.span) : path_span_lo),
        });
        if (unresolved_segments === 0) return hir.QPath.Resolved(qself, path);
        throw SyntaxError();
    }

    ${signature(s)} {
        let self = this;
        if (segment.args) throw SyntaxError();
        let res = self.expect_full_res(segment.id);
        let hir_id = self.lower_node_id(segment.id);
        let infer_args = param_mode === ParamMode.Optional;
        return {
            ident: self.lower_ident(segment.ident),
            hir_id,
            res: self.lower_res(res),
            infer_args,
            args: None,
            delegation_child_segment: ${delegation},
        };
    }
}
`;
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await lowerPathFragment();
  console.log(report);
  await Bun.write(target,ts);
}

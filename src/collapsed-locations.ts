import {attributes,recordDeclarations,type RecordIndex} from "./record-index";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {read,print} from "./choice-head";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Group only the selected inherent methods. Local and foreign expansion
// records remain input data, with equality by the crate and index pair.
export function collapsedLocations(ctx:RecordIndex){
    const scope=definition(ctx.scope,"hygiene::walk_chain_collapsed","fn","rustc_span::hygiene");
    const globals=definition(scope,"with_session_globals","fn","rustc_span");
    signature(globals,"hygiene_data:Lock<hygiene::HygieneData>,");
    signature(globals,"pub fn with_session_globals<R,F>(f:F)->R where F:FnOnce(&SessionGlobals)->R,{SESSION_GLOBALS.with(f)}");
    const def=definition(scope,"LOCAL_CRATE","const","rustc_span::def_id");
    signature(def,"pub const LOCAL_CRATE: CrateNum = CrateNum::ZERO;");
    for(const field of ["local_expn_data:IndexVec<LocalExpnId,Option<ExpnData>>,",
        "foreign_expn_data:FxHashMap<ExpnId,ExpnData>,","syntax_context_data:IndexVec<SyntaxContext,SyntaxContextData>,",
        "pub call_site:Span,","pub(crate) collapse_debuginfo:bool,"])signature(scope,field);
    const {items,implementations}=scope.source();
    function item(name:string,table=items){
        const d=table.get(name);
        need(d,"missing location item "+name);
        return d.row.slice(attributes(d.row).end);
    }
    function pick(ty:string,names:string[]){
        const tables=implementations.flatMap(({row,start})=>
            row[start+1]===ty&&row[start+2]==="{"?[recordDeclarations(row.slice(start+3,-1)).items]:[]);
        return ["impl",ty,"{",...names.flatMap(name=>{
            const matches=tables.filter(table=>table.has(name));
            need(matches.length===1,"missing location method "+ty+"::"+name);
            return item(name,matches[0]);
        }),"}"];
    }
    const rs=[...pick("LocalExpnId",["from_raw"]),...item("ExpnId"),...pick("ExpnId",["as_local"]),
        ...pick("HygieneData",["with","expn_data","outer_expn","walk_chain_collapsed"]),
        ...item("walk_chain_collapsed"),...pick("SyntaxContext",["root","is_root"])];
    const c=read(rs,`impl LocalExpnId{fn from_raw(idx: ExpnIndex) -> LocalExpnId {
        LocalExpnId::from_u32(idx.as_u32())
    }
}
pub struct ExpnId {
    pub krate: CrateNum,
    pub local_id: ExpnIndex,
}
impl ExpnId { pub fn as_local(self) -> Option<LocalExpnId> {
        if self.krate == LOCAL_CRATE { Some(LocalExpnId::from_raw(self.local_id)) } else { None }
    }
}
impl HygieneData{ fn with<R>(f: impl FnOnce(&mut HygieneData) -> R) -> R {
        with_session_globals(|session_globals| f(&mut session_globals.hygiene_data.borrow_mut()))
    }
fn expn_data(&self, expn_id: ExpnId) -> &ExpnData {
        if let Some(expn_id) = expn_id.as_local() {
            self.local_expn_data[expn_id].as_ref().expect("no expansion data for an expansion ID")
        } else {
            &self.foreign_expn_data[&expn_id]
        }
    }
fn outer_expn(&self, ctxt: SyntaxContext) -> ExpnId {
        self.syntax_context_data[ctxt].outer_expn
    }
fn walk_chain_collapsed(&self, mut span: Span, to: Span) -> Span {
        let @orig_span = span;
        let mut @ret_span = span;
        debug!("walk_chain_collapsed({:?}, {:?})", span, to);
        debug!("walk_chain_collapsed: span ctxt = {:?}", span.ctxt());
        while let ctxt = span.ctxt()
            && !ctxt.is_root()
            && ctxt != to.ctxt()
        {
            let outer_expn = self.outer_expn(ctxt);
            debug!("walk_chain_collapsed({:?}): outer_expn={:?}", span, outer_expn);
            let expn_data = self.expn_data(outer_expn);
            debug!("walk_chain_collapsed({:?}): expn_data={:?}", span, expn_data);
            span = expn_data.call_site;
            if expn_data.collapse_debuginfo {
                @ret_span = span;
            }
        }
        debug!("walk_chain_collapsed: for span {:?} >>> return span = {:?}", @orig_span, @ret_span);
        @ret_span
    }
}
pub fn walk_chain_collapsed(span: Span, to: Span) -> Span {
    HygieneData::with(|data| data.walk_chain_collapsed(span, to))
}
impl SyntaxContext{ pub const fn root() -> SyntaxContext {
        SyntaxContext::from_u32(0)
    }
pub const fn is_root(self) -> bool {
        self.as_u32() == SyntaxContext::root().as_u32()
    }}`);
    const ts=`import {Data,Session,debug,Span,SyntaxContext,ExpnIndex,ExpnData,LocalExpnId,CrateNum,LOCAL_CRATE,Option,Some,None} from "@rc2ts/debug-line";`+"\n"+print(c,`function from_raw(idx:ExpnIndex):LocalExpnId{return idx;}
export class ExpnId{
    constructor(readonly krate:CrateNum,readonly local_id:ExpnIndex){}
    as_local():Option<LocalExpnId>{
        return this.krate==LOCAL_CRATE?Some(from_raw(this.local_id)):None;
    }
}
export const session=new Session<HygieneData>();
export class HygieneData{
    constructor(readonly data:Data<ExpnId>){}
    static with<R>(f:(data:HygieneData)=>R):R{
        return session.with_session_globals(session_globals=>f(session_globals.hygiene_data.borrow_mut()));
    }
    expn_data(expn_id:ExpnId):ExpnData{
        let index=expn_id.as_local();
        if(index!==None){
            let data=this.data.local_expn_data.get(index);
            if(!data)throw Error("no expansion data for an expansion ID");
            return data;
        }else{
            return this.data.foreign_expn_data.get(expn_id);
        }
    }
    outer_expn(ctxt:SyntaxContext):ExpnId{
        return this.data.syntax_context_data.at(ctxt)!.outer_expn;
    }
    walk_chain_collapsed(span:Span,to:Span):Span{
        let self=this;
        let @orig_span=span;
        let @ret_span=span;
        debug("walk_chain_collapsed({:?}, {:?})")?.(span,to);
        debug("walk_chain_collapsed: span ctxt = {:?}")?.(span.ctxt());
        for(let ctxt=span.ctxt();!is_root(ctxt)&&ctxt!=to.ctxt();ctxt=span.ctxt()){
            let outer_expn=self.outer_expn(ctxt);
            debug("walk_chain_collapsed({:?}): outer_expn={:?}")?.(span,outer_expn);
            let expn_data=self.expn_data(outer_expn);
            debug("walk_chain_collapsed({:?}): expn_data={:?}")?.(span,expn_data);
            span=expn_data.call_site;
            if(expn_data.collapse_debuginfo){
                @ret_span=span;
            }
        }
        debug("walk_chain_collapsed: for span {:?} >>> return span = {:?}")?.(@orig_span,@ret_span);
        return @ret_span;
    }
}
export function walk_chain_collapsed(span:Span,to:Span):Span{
    return HygieneData.with(data=>data.walk_chain_collapsed(span,to));
}
function root():SyntaxContext{return 0;}
function is_root(self:SyntaxContext){return self===root();}
`);
    checkSimilarity(scope.id,rs.join(" "),ts);
    return ctx.provide(scope,"locations",ts);
}

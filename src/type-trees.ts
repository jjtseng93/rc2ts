import {basename} from "node:path";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import {typeTreeInputs} from "./type-tree-inputs";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  return {a:read(t,`pub fn @functionTree<'@tc>(tcx: TyCtxt<'@tc>, fn_ty: Ty<'@tc>) -> FncTree {
    if tcx.sess.opts.unstable_opts.autodiff.contains(&rustc_session::config::AutoDiff::NoTT) {
        return FncTree { args: vec![], ret: TypeTree::new() };
    }
    if !fn_ty.is_fn() {
        return FncTree { args: vec![], ret: TypeTree::new() };
    }
    let fn_sig = fn_ty.fn_sig(tcx);
    let sig = tcx.instantiate_bound_regions_with_erased(fn_sig);
    let mut args = vec![];
    for ty in sig.inputs().iter() {
        let type_tree = @treeOf(tcx, *ty);
        args.push(type_tree);
    }
    let ret = @treeOf(tcx, sig.output());
    let f = FncTree { args, ret };
    f
}
pub fn @treeOf<'@tc>(tcx: TyCtxt<'@tc>, ty: Ty<'@tc>) -> TypeTree {
    if !tcx.sess.opts.unstable_opts.autodiff.contains(&rustc_session::config::AutoDiff::Enable) {
        return TypeTree::new();
    }
    if tcx.sess.opts.unstable_opts.autodiff.contains(&rustc_session::config::AutoDiff::NoTT) {
        return TypeTree::new();
    }
    let mut visited = Vec::new();
    @walk(tcx, ty, 0, &mut visited, false)
}
const @depthLimit: usize = @@limit;
fn @follow<'@a>(
    ty: Ty<'@a>,
    tcx: TyCtxt<'@a>,
    depth: usize,
    visited: &mut Vec<Ty<'@a>>,
) -> TypeTree {
    let Some(inner_ty) = ty.builtin_deref(true) else {
        bug!("incorrect autodiff typetree handling for type: {}", ty);
    };
    let typing_env = ty::TypingEnv::fully_monomorphized();
    if let ty::Slice(element_ty) = tcx.struct_tail_for_codegen(inner_ty, typing_env).kind() {
        let child = if tcx
            .layout_of(typing_env.as_query_input(inner_ty))
            .is_ok_and(|layout| layout.size.bytes() == 0)
        {
            @walk(tcx, element_ty, depth + 1, visited, false)
        } else {
            @walk(tcx, inner_ty, depth + 1, visited, true)
        };
        return TypeTree(vec![Type {
            offset: -1,
            size: tcx.data_layout.pointer_size().bytes_usize(),
            kind: Kind::RustSlice,
            child,
        }]);
    }
    let child = @walk(tcx, inner_ty, depth + 1, visited, true);
    return TypeTree(vec![Type {
        offset: -1,
        size: tcx.data_layout.pointer_size().bytes_usize(),
        kind: Kind::Pointer,
        child,
    }]);
}
fn @walk<'@tc>(
    tcx: TyCtxt<'@tc>,
    ty: Ty<'@tc>,
    depth: usize,
    visited: &mut Vec<Ty<'@tc>>,
    @target: bool,
) -> TypeTree {
    if depth >= @depthLimit {
        trace!("typetree depth limit {} reached for type: {}", @depthLimit, ty);
        return TypeTree::new();
    }
    if visited.contains(&ty) {
        return TypeTree::new();
    }
    visited.push(ty);
    let tree = match ty.kind() {
        ty::Slice(element_ty) => {
            @walk(tcx, element_ty, depth + 1, visited, false)
        }
        ty::Ref(..) | ty::RawPtr(..) => @follow(ty, tcx, depth, visited),
        ty::Adt(def, _) if def.is_box() => @follow(ty, tcx, depth, visited),
        ty::Array(element_ty, len_const) => {
            let len = len_const.try_to_target_usize(tcx).unwrap_or(0);
            if len == 0 {
                TypeTree::new()
            } else {
                let @elementTree =
                    @walk(tcx, element_ty, depth + 1, visited, false);
                let mut types = Vec::new();
                for elem_type in &@elementTree.0 {
                    types.push(Type::from_ty(-1, elem_type));
                }
                TypeTree(types)
            }
        }
        ty::Tuple(tuple_types) => {
            if tuple_types.is_empty() {
                TypeTree::new()
            } else {
                let mut types = Vec::new();
                let mut @currentOffset = 0;
                for tuple_ty in tuple_types.iter() {
                    let @elementTree =
                        @walk(tcx, tuple_ty, depth + 1, visited, false);
                    let element_layout = tcx
                        .layout_of(ty::TypingEnv::fully_monomorphized().as_query_input(tuple_ty))
                        .ok()
                        .map(|layout| layout.size.bytes_usize())
                        .unwrap_or(0);
                    for elem_type in &@elementTree.0 {
                        let offset = if elem_type.offset == -1 {
                            @currentOffset as isize
                        } else {
                            @currentOffset as isize + elem_type.offset
                        };
                        types.push(Type::from_ty(offset, elem_type));
                    }
                    @currentOffset += element_layout;
                }
                TypeTree(types)
            }
        }
        ty::Adt(adt_def, args) if adt_def.is_struct() => {
            let struct_layout =
                tcx.layout_of(ty::TypingEnv::fully_monomorphized().as_query_input(ty));
            if let Ok(layout) = struct_layout {
                let mut types = Vec::new();
                for (field_idx, field_def) in adt_def.all_fields().enumerate() {
                    let field_ty = field_def.ty(tcx, args);
                    let @fieldTree = @walk(
                        tcx,
                        field_ty.skip_norm_wip(),
                        depth + 1,
                        visited,
                        false,
                    );
                    let field_offset = layout.fields.offset(field_idx).bytes_usize();
                    for elem_type in &@fieldTree.0 {
                        let offset = if elem_type.offset == -1 {
                            field_offset as isize
                        } else {
                            field_offset as isize + elem_type.offset
                        };
                        types.push(Type::from_ty(offset, elem_type));
                    }
                }
                TypeTree(types)
            } else {
                TypeTree::new()
            }
        }
        ty::Char | ty::Bool | ty::Infer(ty::IntVar(_)) | ty::Int(_) | ty::Uint(_) => {
            let kind = Kind::Integer;
            let size = ty.primitive_size(tcx).bytes_usize();
            let offset = if @target { 0 } else { -1 };
            TypeTree(vec![Type { offset, size, kind, child: TypeTree::new() }])
        }
        ty::Float(_) | ty::Infer(ty::FloatVar(_)) => {
            let (enzyme_ty, size) = match ty {
                x if x == tcx.types.f16 => (Kind::Half, 2),
                x if x == tcx.types.f32 => (Kind::Float, 4),
                x if x == tcx.types.f64 => (Kind::Double, 8),
                x if x == tcx.types.f128 => (Kind::F128, 16),
                _ => bug!("Unexpected floating point type: {:?}", ty),
            };
            let offset = if @target { 0 } else { -1 };
            TypeTree(vec![Type { offset, size, kind: enzyme_ty, child: TypeTree::new() }])
        }
        _ => TypeTree::new(),
    };
    let popped = visited.pop();
    debug_assert_eq!(popped, Some(ty));
    tree
}
`)};
}

export function typeTrees(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["TypeTree","FncTree","RustSlice","AutoDiff","builtin_deref"].every(k=>tokens.includes(k)))return;
  const {a,emit,d,notes}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  distinct([a.functionTree[0],a.treeOf[0],a.follow[0],a.walk[0],a.depthLimit[0],...d.uses.map(u=>u.local),"Vec","usize","isize","Some","debug_assert_eq"]);
  distinct([a.target[0],a.fieldTree[0],a.elementTree[0],a.currentOffset[0],"tcx","tree","layout","visited","types","ty_","field_idx","offset","depth","ty","k"]);
  const max=a.limit[0];
  need(/^(?:0|[1-9]\d*)$/.test(max)&&Number.isSafeInteger(Number(max)),"type tree depth");
  const target=typeTreeInputs(ctx,d,rustTokens('"typetree depth limit {} reached for type: {}", '+a.depthLimit[0]+', ty'));
  const check=resolve.cfg?.has("debug_assertions")??true;
  return emit`${notes(0,"use")}import {FncTree,Kind,Type,TypeTree} from "${target.tree}"
import {bug,trace,TyCtxt,ty,Ty,rustc_session,Vec,usize,isize,debug_assert_eq,Some,Option} from "./${basename(ctx.scope.file,".rs")}.inputs"
${notes(0,"fn","functionTree")}export function @functionTree<$tcx>(tcx:TyCtxt<$tcx>,fn_ty:Ty<$tcx>):FncTree{
${notes(4,"if","tcx")}    if(tcx.sess.opts.unstable_opts.autodiff.contains(rustc_session.config.AutoDiff.NoTT)){
        return {args:[],ret:TypeTree.new()}
    }
${notes(4,"if","!","fn_ty")}    if(!fn_ty.is_fn()){
        return {args:[],ret:TypeTree.new()}
    }
${notes(4,"let","fn_sig")}    let fn_sig=fn_ty.fn_sig(tcx)
    let sig=tcx.instantiate_bound_regions_with_erased(fn_sig)
${notes(4,"let","mut","args")}    let args=[]
    for(let ty of sig.inputs().iter()){
        let type_tree=@treeOf(tcx,ty)
        args.push(type_tree)
    }
${notes(4,"let","ret")}    let ret=@treeOf(tcx,sig.output())
    let f={args,ret}
    return f
}
${notes(0,"fn","treeOf")}export function @treeOf<$tcx>(tcx:TyCtxt<$tcx>,ty:Ty<$tcx>):TypeTree{
    if(!tcx.sess.opts.unstable_opts.autodiff.contains(rustc_session.config.AutoDiff.Enable)){
        return TypeTree.new()
    }
${notes(4,"if","tcx")}    if(tcx.sess.opts.unstable_opts.autodiff.contains(rustc_session.config.AutoDiff.NoTT)){
        return TypeTree.new()
    }
    let visited=Vec.new<Ty<$tcx>>()
    return @walk(tcx,ty,0,visited,false)
}
${notes(0,"const","depthLimit")}const @depthLimit:usize=${max}
${notes(0,"fn","follow")}function @follow<$a>(t:Ty<$a>,tcx:TyCtxt<$a>,depth:usize,visited:Vec<Ty<$a>>):TypeTree{
    let inner_ty=t.builtin_deref(true)
    if(!inner_ty)return bug("incorrect autodiff typetree handling for type: {}",t)
${notes(4,"let","typing_env")}    let typing_env=ty.TypingEnv.fully_monomorphized<$a>()
${notes(4,"if","let","ty")}    let tail=tcx.struct_tail_for_codegen(inner_ty,typing_env).kind()
    if(tail.tag===ty.Slice){
        let element_ty=tail.element_ty
        let layout=tcx.layout_of(ty.TypingEnv.as_query_input(typing_env,inner_ty))
${notes(8,"let","child")}        let child=layout.ok&&layout.value.size.bytes()===0n
        ?@walk(tcx,element_ty,depth+1,visited,false)
        :@walk(tcx,inner_ty,depth+1,visited,true)
        return new TypeTree([new Type({offset:-1,size:tcx.data_layout.pointer_size().bytes_usize(),kind:Kind.RustSlice,child})])
    }
${notes(4,"let","child")}    let child=@walk(tcx,inner_ty,depth+1,visited,true)
    return new TypeTree([new Type({offset:-1,size:tcx.data_layout.pointer_size().bytes_usize(),kind:Kind.Pointer,child})])
}
${notes(0,"fn","walk")}function @walk<$tcx>(tcx:TyCtxt<$tcx>,ty_:Ty<$tcx>,depth:usize,visited:Vec<Ty<$tcx>>,@target:boolean):TypeTree{
${notes(4,"if","depth")}    if(depth>=@depthLimit){
        trace("typetree depth limit {} reached for type: {}")?.([@depthLimit,ty_])
        return TypeTree.new()
    }
${notes(4,"if","visited")}    if(visited.includes(ty_)){
        return TypeTree.new()
    }
    visited.push(ty_)
    let k=ty_.kind(),tree:TypeTree
${notes(4,"ty","::","Slice")}    if(k.tag===ty.Slice){
        tree=@walk(tcx,k.element_ty,depth+1,visited,false)
    }else if(k.tag===ty.Ref||k.tag===ty.RawPtr){
        tree=@follow(ty_,tcx,depth,visited)
    }else if(k.tag===ty.Adt&&k.def.is_box()){
        tree=@follow(ty_,tcx,depth,visited)
    }else if(k.tag===ty.Array){
        let {element_ty,len_const}=k
        let len=len_const.try_to_target_usize(tcx)??0n
        if(len===0n){
            tree=TypeTree.new()
        }else{
            let @elementTree=@walk(tcx,element_ty,depth+1,visited,false)
            let types=Vec.new<Type>()
            for(let elem_type of @elementTree.v){
                if(!(elem_type instanceof Type))throw TypeError("expected Type")
                types.push(Type.from_ty(-1,elem_type))
            }
            tree=new TypeTree(types)
        }
    }else if(k.tag===ty.Tuple){
        let tuple_types=k.tuple_types
        if(tuple_types.is_empty()){
            tree=TypeTree.new()
        }else{
            let types=Vec.new<Type>()
            let @currentOffset=0
            for(let tuple_ty of tuple_types.iter()){
                let @elementTree=@walk(tcx,tuple_ty,depth+1,visited,false)
                let layout=tcx.layout_of(ty.TypingEnv.as_query_input(ty.TypingEnv.fully_monomorphized(),tuple_ty))
                let element_layout=layout.ok?layout.value.size.bytes_usize():0
                for(let elem_type of @elementTree.v){
                    if(!(elem_type instanceof Type))throw TypeError("expected Type")
                    let offset=elem_type.offset===-1?@currentOffset:@currentOffset+elem_type.offset
                    types.push(Type.from_ty(offset,elem_type))
                }
                @currentOffset+=element_layout
            }
            tree=new TypeTree(types)
        }
    }else if(k.tag===ty.Adt&&k.def.is_struct()){
        let {def:adt_def,args}=k
        let struct_layout=tcx.layout_of(ty.TypingEnv.as_query_input(ty.TypingEnv.fully_monomorphized(),ty_))
        if(struct_layout.ok){
            let layout=struct_layout.value
            let types=Vec.new<Type>()
            for(let [field_idx,field_def] of adt_def.all_fields().enumerate()){
                let field_ty=field_def.ty(tcx,args)
                let @fieldTree=@walk(tcx,field_ty.skip_norm_wip(),depth+1,visited,false)
                let field_offset=layout.fields.offset(field_idx).bytes_usize()
                for(let elem_type of @fieldTree.v){
                    if(!(elem_type instanceof Type))throw TypeError("expected Type")
                    let offset=elem_type.offset===-1?field_offset:field_offset+elem_type.offset
                    types.push(Type.from_ty(offset,elem_type))
                }
            }
            tree=new TypeTree(types)
        }else{
            tree=TypeTree.new()
        }
    }else if(k.tag===ty.Char||k.tag===ty.Bool||k.tag===ty.Infer&&k.infer===ty.IntVar||k.tag===ty.Int||k.tag===ty.Uint){
        let kind=Kind.Integer
        let size=ty_.primitive_size(tcx).bytes_usize()
        let offset=@target?0:-1
        tree=new TypeTree([new Type({offset,size,kind,child:TypeTree.new()})])
    }else if(k.tag===ty.Float||k.tag===ty.Infer&&k.infer===ty.FloatVar){
        let enzyme_ty:Kind,size:number
        switch(ty_){
            case tcx.types.f16:enzyme_ty=Kind.Half;size=2;break
            case tcx.types.f32:enzyme_ty=Kind.Float;size=4;break
            case tcx.types.f64:enzyme_ty=Kind.Double;size=8;break
            case tcx.types.f128:enzyme_ty=Kind.F128;size=16;break
            default:return bug("Unexpected floating point type: {:?}",ty_)
        }
        let offset=@target?0:-1
        tree=new TypeTree([new Type({offset,size,kind:enzyme_ty,child:TypeTree.new()})])
    }else{
        tree=TypeTree.new()
    }
    let popped=visited.pop()
${check?"    debug_assert_eq(popped,Some(ty_))":""}
    return tree
}
`+notes(0);
}

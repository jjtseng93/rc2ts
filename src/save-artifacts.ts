import {basename} from "node:path";
import {read} from "./choice-head";
import {visitorSource} from "./visitor-source";
import {artifactInputs} from "./artifact-inputs";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";

export function saveArtifacts(tokens:Row,get:()=>RecordIndex){
    if(!["UnordMap","emit_warn","new_work_products","link_or_copy"].every(word=>tokens.includes(word)))return;
    const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`
        pub fn @save(@sess:&Session,@session:&mut IncrCompSession,@name:&str,@files:&[(&'static str,&Path)],){
            debug!(?@name,?@files);
            assert!(@sess.opts.incremental.is_some());
            let mut @saved=UnordMap::default();
            for(@ext,@path)in @files{
                let @file=format!(@@format);
                let @destination=@join(@session,&@file);
                match link_or_copy(@path,&@destination,false){
                    Ok(_)=>{let _=@saved.insert(@ext.to_string(),@file);}
                    Err(@error)=>{@sess.dcx().emit_warn(diagnostics::@warning{from:@path,to:&@destination,@error,});}
                }
            }
            let @product=WorkProduct{cgu_name:@name.to_string(),@saved};
            debug!(?@product);
            let @id=WorkProductId::@key(@name);
            @session.new_work_products.insert(@id,@product);
        }
        #[derive(Debug,Encodable,Decodable)]
        pub(crate) struct @serialized{pub @index:WorkProductId,pub @value:WorkProduct,}
    `)}));
    const imports=["std::path::Path","rustc_data_structures::unord::UnordMap","rustc_fs_util::link_or_copy",
        "rustc_macros::Decodable","rustc_macros::Encodable","rustc_middle::dep_graph::IncrCompSession",
        "rustc_middle::dep_graph::WorkProduct","rustc_middle::dep_graph::WorkProductId","rustc_session::Session",
        "tracing::debug","crate::diagnostics","crate::persist::fs"];
    need(d.uses.length===imports.length&&d.uses.every((u,i)=>!u.vis&&(u.glob||u.local===u.path.at(-1))&&Boolean(u.glob)===(i===imports.length-1)
        &&u.path.join("::")===imports[i]),"cache imports");
    need(a.saved[0]==="saved_files"&&a.error[0]==="err"&&a.format[0]==='"{'+a.name[0]+'}.{'+a.ext[0]+'}"',"cache key format");
    const ctx=get();
    const {link,join}=artifactInputs(ctx,a.join[0],a.key[0],a.warning[0]);
    const local=basename(ctx.scope.file,".rs");
    return emit`${notes(0,"use")}import {Path,Pair,UnordMap,IncrCompSession,WorkProduct,WorkProductId,Session,debug,assert,diagnostics} from "./${local}.api";
import {link_or_copy} from "${link}";
import {@join} from "${join}";

${notes(0,"fn","save")}export async function @save(
    @sess: Session,
    @session: IncrCompSession,
    @name: string,
    @files: readonly Pair<string, Path>[],
) {
    debug("?@name, ?@files", {@name, @files});
    assert(@sess.opts.incremental !== null);
    let @saved = UnordMap.default();
    for (const {first:@ext, second:@path} of @files) {
        let @file = @name + "." + @ext;
        let @destination = @join(@session, @file);
${notes(8,"Ok")}        const result = link_or_copy(@path, @destination, false);
        if (await result.is_ok()) {
            @saved.insert(@ext, @file);
        } else {
            const @error = result.unwrap_err();
            @sess.dcx().emit_warn(diagnostics.@warning({
                from: @path,
                to: @destination,
                @error,
            }));
        }
    }
    let @product: WorkProduct = { cgu_name: @name, @saved };
    debug("?@product", {@product});
    let @id = WorkProductId.@key(@name);
    @session.new_work_products.insert(@id, @product);
}

// #[derive(Debug, Encodable, Decodable)]
export interface @serialized {
${notes(4,"index",":")}    @index: WorkProductId,
${notes(4,"value",":")}    @value: WorkProduct,
}
${notes(0)}`;
}

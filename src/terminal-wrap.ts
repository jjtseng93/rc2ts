import {literal} from "./byte-scans";
import type {Row} from "./item-syntax";
import {requireShape,type Capture} from "./record-repetitions";
import {ensure} from "./sequence-expr";

// Recognize the reverse separator search and the forward whitespace
// fallback together. A byte increment after a separator is valid only for
// ASCII separators. The host iterator counts Unicode scalars in both paths.
export function wrapColumns(row:Row,v:Capture){
  const at=row.indexOf("contains"),open=row.lastIndexOf("[",at);
  ensure(open>0&&row[at-2]==="]");
  const seps=row.slice(open+1,at-2).filter(t=>t!==",");
  ensure(seps.length&&seps.every(t=>/^'[ -~]'$/.test(literal(t))));
  v.href=row[row.indexOf("Some")+2];
  requireShape(row,String.raw`
    @open(@buf, @style)?;

    let @ind_ws = &b"          "[..@indent];
    let mut @to_write = @text;
    if let Some(@href) = @url {
        write!(@buf, "\x1b]8;;{${v.href}}\x1b\\")?;
    }
    @cursor.with(|@cur| {
        loop {
            if @cur.get() == 0 {
                @buf.write_all(@ind_ws)?;
                @cur.set(@indent);
            }
            let @ch_count = @width.get() - @cur.get();
            let mut @iter = @to_write.char_indices();
            let Some((@end_idx, @_ch)) = @iter.nth(@ch_count) else {
                @buf.write_all(@to_write.as_bytes())?;
                @cur.set(@cur.get() + @to_write.chars().count());
                break;
            };

            if let Some((@break_idx, @ch)) = @to_write[..@end_idx]
                .char_indices()
                .rev()
                .find(|(@_idx, @ch)| @ch.is_whitespace() || [${seps.join(', ')}].contains(@ch))
            {
                if @ch.is_whitespace() {
                    writeln!(@buf, "{}", &@to_write[..@break_idx])?;
                    @to_write = @to_write[@break_idx..].trim_start();
                } else {
                    writeln!(@buf, "{}", &@to_write.get(..@break_idx + 1).unwrap_or(@to_write))?;
                    @to_write = @to_write.get(@break_idx + 1..).unwrap_or_default().trim_start();
                }
            } else {
                let @ws_idx =
                    @iter.find(|(_, @ch)| @ch.is_whitespace()).map_or(@to_write.len(), |(@idx, _)| @idx);
                writeln!(@buf, "{}", &@to_write[..@ws_idx])?;
                @to_write = @to_write.get(@ws_idx + 1..).map_or("", str::trim_start);
            }
            @cur.set(0);
        }
        if @url.is_some() {
            @buf.write_all(b"\x1b]8;;\x1b\\")?;
        }
        @close(@buf, @style)?;
        Ok(())
    })
  `,v);
  return String.raw`export function ${v.wrap}(${v.buf}:Vec<u8>,${v.text}:str,${v.indent}:usize,${v.url}:Option<str>,${v.style}:Option<Style>):io.Result{
    ${v.open}(${v.buf},${v.style});
    const ${v.ind_ws}=str("          ").slice(0,${v.indent});
    let ${v.to_write}=${v.text};
    if(${v.url}!==None)${v.buf}.write_all("\x1b]8;;"+${v.url}+"\x1b\\");
    const ${v.cur}=${v.cursor};
    while(true){
        if(${v.cur}.get()===0){
            ${v.buf}.write_all(${v.ind_ws});
            ${v.cur}.set(${v.indent});
        }
        const ${v.ch_count}=${v.width}.get()-${v.cur}.get();
        const ${v.iter}=str(${v.to_write}).char_indices();
        const $next=${v.iter}.nth(${v.ch_count});
        if(!$next){
            ${v.buf}.write_all(${v.to_write});
            ${v.cur}.set(${v.cur}.get()+str(${v.to_write}).chars().count());
            break;
        }
        const [${v.end_idx},${v._ch}]=$next;
        const $found=str(${v.to_write}.slice(0,${v.end_idx})).char_indices().rev()
            .find(${v.ch}=>is_whitespace(${v.ch})||[${seps.join(', ')}].includes(${v.ch}));
        if($found){
            const [${v.break_idx},${v.ch}]=$found;
            if(is_whitespace(${v.ch})){
                writeln(${v.buf},${v.to_write}.slice(0,${v.break_idx}));
                ${v.to_write}=trim_start(${v.to_write}.slice(${v.break_idx}));
            }else{
                writeln(${v.buf},${v.to_write}.slice(0,${v.break_idx}+1));
                ${v.to_write}=trim_start(${v.to_write}.slice(${v.break_idx}+1));
            }
        }else{
            const ${v.ws_idx}=${v.iter}.find(is_whitespace)?.[0]??${v.to_write}.length;
            writeln(${v.buf},${v.to_write}.slice(0,${v.ws_idx}));
            ${v.to_write}=str(${v.to_write}).get(${v.ws_idx}+1).map_or("",trim_start);
        }
        ${v.cur}.set(0);
    }
    if(${v.url}!==None)${v.buf}.write_all("\x1b]8;;\x1b\\");
    ${v.close}(${v.buf},${v.style});
    return Ok(undefined);
}`;
}

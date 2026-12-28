import {shape} from "./record-repetitions";
import {shebang} from "./lexer-entry";

// Match the cursor operations and their data flow. All offsets returned to
// Rust are UTF-8 byte counts, even when indexOf found a UTF-16 position.
export function lexerFunction(row:string[],imports:Set<string>){
  row=row.filter(t=>!t.startsWith("//"));
  if(shape(row.slice(0,13),"fn @name(input:&str)->Option<usize>")&&
     row.includes("strip_prefix")&&row.includes("doc_style")&&row.includes("matches")){
    imports.add("type usize");
    imports.add("type Option");
    imports.add("str");
    return shebang(row,row[1]).ts;
  }
  {
    const v=shape(row,String.raw`fn @name(@input: &str, @prefix_len: u32) -> Result<(), RawStrError> {
    debug_assert!(!@input.is_empty());
    let mut @cursor = Cursor::new(@input, FrontmatterAllowed::@No);
    for _ in 0..@prefix_len {
        @cursor.bump().unwrap();
    }
    @cursor.@raw_double_quoted_string(@prefix_len).map(|_| ())
}`);
    if(v){
      imports.add("Ok");
      imports.add("type Result");
      imports.add("debug_assert");
      imports.add("type u32");
      imports.add("str");
      return String.raw`export function ${v.name}(${v.input}:str,${v.prefix_len}:u32):Result<void,RawStrErrorValue>{
    debug_assert(!str(${v.input}).is_empty());
    const ${v.cursor}=Cursor.new(${v.input},FrontmatterAllowed.${v.No});
    for(let i=0;i<${v.prefix_len};i++)if(${v.cursor}.bump()===null)throw Error("None");
    const result=${v.cursor}.${v.raw_double_quoted_string}(${v.prefix_len}).result;
    return result.ok?Ok(undefined):result;
}`;
    }
  }
}

export function lexerMethod(row:string[],access:string,imports:Set<string>){
  row=row.filter(t=>!t.startsWith("//"));
  {
    const v=shape(row,String.raw`fn @name(&mut self) -> Option<GuardedStr> {
        debug_assert!(self.prev() != '#');
        let mut @n_start_hashes: u32 = 0;
        while self.first() == '#' {
            @n_start_hashes += 1;
            self.bump();
        }
        if self.first() != '"' {
            return None;
        }
        self.bump();
        debug_assert!(self.prev() == '"');
        let terminated = self.@double_quoted_string();
        if !terminated {
            let token_len = self.pos_within_token();
            self.reset_pos_within_token();
            return Some(GuardedStr { n_hashes: @n_start_hashes, terminated: false, token_len });
        }
        let mut @n_end_hashes = 0;
        while self.first() == '#' && @n_end_hashes < @n_start_hashes {
            @n_end_hashes += 1;
            self.bump();
        }
        self.@eat_literal_suffix();
        let token_len = self.pos_within_token();
        self.reset_pos_within_token();
        Some(GuardedStr { n_hashes: @n_start_hashes, terminated: true, token_len })
}`);
    if(v){
      imports.add("type Option");
      imports.add("type u32");
      imports.add("debug_assert");
      return String.raw`    ${access} ${v.name}(): Option<GuardedStr>{
        const self=this;
        debug_assert(self.prev()!=='#');
        let ${v.n_start_hashes}:u32=0;
        while(self.first()==='#'){
            ${v.n_start_hashes}+=1;
            self.bump();
        }
        if(self.first()!=='"')return null;
        self.bump();
        debug_assert(self.prev()==='"');
        const terminated=self.${v.double_quoted_string}();
        if(!terminated){
            const token_len=self.pos_within_token();
            self.reset_pos_within_token();
            return {n_hashes:${v.n_start_hashes},terminated:false,token_len};
        }
        let ${v.n_end_hashes}=0;
        while(self.first()==='#'&&${v.n_end_hashes}<${v.n_start_hashes}){
            ${v.n_end_hashes}+=1;
            self.bump();
        }
        self.${v.eat_literal_suffix}();
        const token_len=self.pos_within_token();
        self.reset_pos_within_token();
        return {n_hashes:${v.n_start_hashes},terminated:true,token_len};
    }`;
    }
  }
  // Private Rust methods are also used in the containing module and
  // its child test module. TS private would forbid those calls.
  {
    const v=shape(row,String.raw`fn @name(&mut self, @prefix_len: u32) -> Result<u8, RawStrError> {
        let @n_hashes = self.@raw_string_unvalidated(@prefix_len)?;
        match u8::try_from(@n_hashes) {
            Ok(num) => Ok(num),
            Err(_) => Err(RawStrError::@TooManyDelimiters { found: @n_hashes }),
        }
}`);
    if(v){
      imports.add("type u8");
      imports.add("type u32");
      imports.add("CheckedResult");
      imports.add("Ok");
      imports.add("Err");
      return String.raw`    public ${v.name}(${v.prefix_len}:u32):CheckedResult<u8,RawStrErrorValue>{
        const self=this;
        const result=self.${v.raw_string_unvalidated}(${v.prefix_len});
        if(!result.ok)return new CheckedResult(result);
        const ${v.n_hashes}=result.value;
        if(${v.n_hashes}<=255)return new CheckedResult(Ok(${v.n_hashes}));
        return new CheckedResult(Err({tag:RawStrError.${v.TooManyDelimiters},found:${v.n_hashes}}));
    }`;
    }
  }
  {
    const v=shape(row,String.raw`fn @name(&mut self, @prefix_len: u32) -> Result<u32, RawStrError> {
        debug_assert!(self.prev() == 'r');
        let @start_pos = self.pos_within_token();
        let mut possible_terminator_offset = None;
        let mut @max_hashes = 0;
        let mut @eaten = 0;
        while self.first() == '#' {
            @eaten += 1;
            self.bump();
        }
        let @n_start_hashes = @eaten;
        match self.bump() {
            Some('"') => (),
            c => {
                let c = c.unwrap_or(@EOF_CHAR);
                return Err(RawStrError::@InvalidStarter { bad_char: c });
            }
        }
        loop {
            self.eat_until(b'"');
            if self.is_eof() {
                return Err(RawStrError::@NoTerminator {
                    expected: @n_start_hashes,
                    found: @max_hashes,
                    possible_terminator_offset,
                });
            }
            self.bump();
            let mut @n_end_hashes = 0;
            while self.first() == '#' && @n_end_hashes < @n_start_hashes {
                @n_end_hashes += 1;
                self.bump();
            }
            if @n_end_hashes == @n_start_hashes {
                return Ok(@n_start_hashes);
            } else if @n_end_hashes > @max_hashes {
                possible_terminator_offset =
                    Some(self.pos_within_token() - @start_pos - @n_end_hashes + @prefix_len);
                @max_hashes = @n_end_hashes;
            }
        }
}`);
    if(v){
      imports.add("type Option");
      imports.add("type u32");
      imports.add("type Result");
      imports.add("Err");
      imports.add("Ok");
      imports.add("debug_assert");
      return String.raw`    ${access} ${v.name}(${v.prefix_len}:u32):Result<u32,RawStrErrorValue>{
        const self=this;
        debug_assert(self.prev()==='r');
        const ${v.start_pos}=self.pos_within_token();
        let possible_terminator_offset:Option<u32>=null;
        let ${v.max_hashes}=0;
        let ${v.eaten}=0;
        while(self.first()==='#'){
            ${v.eaten}+=1;
            self.bump();
        }
        const ${v.n_start_hashes}=${v.eaten};
        const c=self.bump();
        if(c!=='"')return Err({tag:RawStrError.${v.InvalidStarter},bad_char:c??${v.EOF_CHAR}});
        while(true){
            self.eat_until(34);
            if(self.is_eof()){
                return Err({tag:RawStrError.${v.NoTerminator},expected:${v.n_start_hashes},found:${v.max_hashes},possible_terminator_offset});
            }
            self.bump();
            let ${v.n_end_hashes}=0;
            while(self.first()==='#'&&${v.n_end_hashes}<${v.n_start_hashes}){
                ${v.n_end_hashes}+=1;
                self.bump();
            }
            if(${v.n_end_hashes}===${v.n_start_hashes}){
                return Ok(${v.n_start_hashes});
            }else if(${v.n_end_hashes}>${v.max_hashes}){
                possible_terminator_offset=self.pos_within_token()-${v.start_pos}-${v.n_end_hashes}+${v.prefix_len};
                ${v.max_hashes}=${v.n_end_hashes};
            }
        }
    }`;
    }
  }
  {
    const v=shape(row,String.raw`fn @name(&mut self, has_invalid_preceding_whitespace: bool) -> TokenKind {
        debug_assert_eq!('-', self.prev());
        let @pos = self.pos_within_token();
        self.eat_while(|c| c == '-');
        let @length_opening = self.pos_within_token() - @pos + 1;
        debug_assert!(@length_opening >= 3);
        self.eat_while(|ch| ch != '\n' && @is_horizontal_whitespace(ch));
        if @is_id_start(self.first()) {
            self.bump();
            self.eat_while(|c| @is_id_continue(c) || c == '-' || c == '.');
        }
        self.eat_while(|ch| ch != '\n' && @is_horizontal_whitespace(ch));
        let invalid_infostring = self.first() != '\n';
        let mut @found = false;
        let @nl_fence_pattern = format!("\n{:-<1$}", "", @length_opening as usize);
        if let Some(@closing) = self.as_str().find(&@nl_fence_pattern) {
            self.bump_bytes(@closing + @nl_fence_pattern.len());
            self.eat_until(b'\n');
            @found = true;
        }
        if !@found {
            let mut @rest = self.as_str();
            let mut @potential_closing = @rest
                .find("\n---")
                .map(|x| x + 1)
                .or_else(|| @rest.find("\nuse "))
                .or_else(|| @rest.find("\n//!"))
                .or_else(|| @rest.find("\n#!["));
            if @potential_closing.is_none() {
                let mut @base_index = 0;
                while let Some(@closing) = @rest.find("---") {
                    let @preceding_chars_start = @rest[..@closing].rfind("\n").map_or(0, |i| i + 1);
                    if @rest[@preceding_chars_start..@closing].chars().all(@is_horizontal_whitespace) {
                        @potential_closing = Some(@closing + @base_index);
                        break;
                    } else {
                        @rest = &@rest[@closing + 3..];
                        @base_index += @closing + 3;
                    }
                }
            }
            if let Some(@potential_closing) = @potential_closing {
                self.bump_bytes(@potential_closing);
                self.eat_until(b'\n');
            } else {
                self.eat_while(|_| true);
            }
        }
        @Frontmatter { has_invalid_preceding_whitespace, invalid_infostring }
}`);
    if(v){
      imports.add("debug_assert");
      imports.add("type bool");
      imports.add("str");
      return String.raw`    ${access} ${v.name}(has_invalid_preceding_whitespace: bool): TokenKind {
        const self=this;
        debug_assert('-'===self.prev());
        const ${v.pos}=self.pos_within_token();
        self.eat_while(c=>c==='-');
        const ${v.length_opening}=self.pos_within_token()-${v.pos}+1;
        debug_assert(${v.length_opening}>=3);
        self.eat_while(ch=>ch!=='\n'&&${v.is_horizontal_whitespace}(ch));
        if(${v.is_id_start}(self.first())){
            self.bump();
            self.eat_while(c=>${v.is_id_continue}(c)||c==='-'||c==='.');
        }
        self.eat_while(ch=>ch!=='\n'&&${v.is_horizontal_whitespace}(ch));
        const invalid_infostring=self.first()!=='\n';
        let ${v.found}=false;
        const ${v.nl_fence_pattern}="\n"+"-".repeat(${v.length_opening});
        const ${v.closing}=self.as_str().indexOf(${v.nl_fence_pattern});
        if(${v.closing}>=0){
            self.bump_bytes(Buffer.byteLength(self.as_str().slice(0,${v.closing}+${v.nl_fence_pattern}.length)));
            self.eat_until(10);
            ${v.found}=true;
        }
        if(!${v.found}){
            let ${v.rest}=self.as_str();
            let ${v.potential_closing}=${v.rest}.indexOf("\n---");
            if(${v.potential_closing}>=0)${v.potential_closing}+=1;
            if(${v.potential_closing}<0)${v.potential_closing}=${v.rest}.indexOf("\nuse ");
            if(${v.potential_closing}<0)${v.potential_closing}=${v.rest}.indexOf("\n//!");
            if(${v.potential_closing}<0)${v.potential_closing}=${v.rest}.indexOf("\n#![");
            if(${v.potential_closing}<0){
                let ${v.base_index}=0;
                let ${v.closing};
                while((${v.closing}=${v.rest}.indexOf("---"))>=0){
                    const ${v.preceding_chars_start}=${v.rest}.slice(0,${v.closing}).lastIndexOf("\n")+1;
                    if(str(${v.rest}.slice(${v.preceding_chars_start},${v.closing})).chars().all(${v.is_horizontal_whitespace})){
                        ${v.potential_closing}=${v.closing}+${v.base_index};
                        break;
                    }else{
                        ${v.rest}=${v.rest}.slice(${v.closing}+3);
                        ${v.base_index}+=${v.closing}+3;
                    }
                }
            }
            if(${v.potential_closing}>=0){
                self.bump_bytes(Buffer.byteLength(self.as_str().slice(0,${v.potential_closing})));
                self.eat_until(10);
            }else{
                self.eat_while(_=>true);
            }
        }
        return {tag:TokenKind.${v.Frontmatter},has_invalid_preceding_whitespace,invalid_infostring};
    }`;
    }
  }
}

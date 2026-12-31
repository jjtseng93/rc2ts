// A registry-shaped declaration fixture keeps these probes independent of
// the host's cargo cache and of any adjacent Rust checkout.
export const syntax=`
pub mod parse {
    pub trait Parse: Sized { fn parse(input: ParseStream) -> Result<Self>; }
    pub type ParseStream<'a> = &'a ParseBuffer<'a>;
    pub struct ParseBuffer<'a>(&'a ());
    impl<'a> ParseBuffer<'a> { pub fn parse<T: Parse>(&self)->Result<T>{ T::parse(self) } }
}
pub type Result<T> = core::result::Result<T,Error>;
pub struct Attribute { pub meta:Meta }
impl Attribute {
    pub fn parse_outer(input:ParseStream)->Result<Vec<Self>> { parse_outer(input) }
    pub fn path(&self)->&Path { self.meta.path() }
}
pub enum Meta { Path(Path), List(MetaList), NameValue(MetaNameValue) }
pub struct MetaNameValue { pub path:Path, pub value:Expr }
pub enum Expr { Lit(ExprLit), Call(ExprCall) }
pub enum Lit { Int(LitInt), Str(LitStr) }
pub struct LitStr(String);
pub struct LitInt(String);
pub enum Visibility { Public(Pub), Restricted(VisRestricted), Inherited }
pub use proc_macro2::Ident;
pub fn Ident(marker:TokenMarker)->Ident { match marker {} }
#[macro_export] macro_rules! parse_macro_input {
    ($source:ident as $kind:ty) => {
        match $crate::parse::<$kind>($source) { Ok(value)=>value, Err(e)=>return e.to_compile_error().into() }
    };
}
#[macro_export] macro_rules! braced {
    ($content:ident in $cursor:expr) => {
        match $crate::__private::parse_braces(&$cursor) {
            Ok(group)=>{ $content=group.content;group.token }
            Err(e)=>return Err(e),
        }
    };
}
#[macro_export] macro_rules! Token {
    [struct] => {$crate::token::Struct};
    [const] => {$crate::token::Const};
    [=] => {$crate::token::Eq};
    [;] => {$crate::token::Semi};
}
`;
export const quoting=`#[macro_export] macro_rules! quote {
    ($($tt:tt)*)=>{{let mut output=$crate::__private::TokenStream::new();$crate::quote_each_token!{output $($tt)*} output}};
}`;

#[repr(u8)]
enum Tree<'a> {
    Leaf(i32),
    Branch(&'a Tree<'a>, &'a Tree<'a>),
}

impl Tree<'_> {
    fn sum(&self) -> i32 {
        match self {
            Tree::Leaf(value) => *value,
            Tree::Branch(left, right) => left.sum() + right.sum(),
        }
    }
}

#[repr(C)]
struct Header {
    kind: u8,
    length: u32,
    flags: u16,
}

fn double(n: i32) -> i32 {
    n * 2
}

fn main() {
    let left = Tree::Leaf(double(5));
    let middle = Tree::Leaf(12);
    let right = Tree::Leaf(20);
    let pair = Tree::Branch(&left, &middle);
    let root = Tree::Branch(&pair, &right);
    println!("🌳 {}", root.sum());
    println!("{} {} {}", std::mem::size_of::<Header>(), std::mem::align_of::<Header>(), std::mem::offset_of!(Header, length));
    println!("{} {}", std::mem::size_of::<Tree>(), std::mem::align_of::<Tree>());
}

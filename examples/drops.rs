struct Trace { id: i32 }

impl Drop for Trace {
    fn drop(&mut self) {
        println!("drop {}", self.id);
    }
}

#[derive(Clone, Copy)]
struct Pair { x: i32, y: i32 }

fn main() {
    let first = Trace { id: 1 };
    let second = Trace { id: 2 };
    {
        let _inner = Trace { id: 3 };
        let moved = second;
        println!("moved {}", moved.id);
    }
    let mut a = Pair { x: 8, y: 13 };
    let b = a;
    a.x = 5;
    let Pair { x, y } = b;
    let (left, right) = (x, y);
    println!("{} {} {}", a.x, left, right);
    drop(first);
}

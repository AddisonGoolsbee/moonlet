;; acc = row 0 of w plus the sum over j < n of row idx[j] times vals[j]; rows are cols4 groups of four f32 columns.
(module
  (import "env" "memory" (memory 1))
  (func (export "layer") (param $w i32) (param $cols4 i32) (param $idx i32) (param $vals i32) (param $n i32) (param $acc i32)
    (local $stride i32) (local $c i32) (local $j i32) (local $row i32) (local $v v128)
    (local.set $stride (i32.shl (local.get $cols4) (i32.const 4)))
    (block $filled (loop $fill
      (br_if $filled (i32.ge_u (local.get $c) (local.get $stride)))
      (v128.store (i32.add (local.get $acc) (local.get $c)) (v128.load (i32.add (local.get $w) (local.get $c))))
      (local.set $c (i32.add (local.get $c) (i32.const 16)))
      (br $fill)))
    (block $summed (loop $rows
      (br_if $summed (i32.ge_u (local.get $j) (local.get $n)))
      (local.set $row (i32.add (local.get $w) (i32.mul (i32.load (i32.add (local.get $idx) (i32.shl (local.get $j) (i32.const 2)))) (local.get $stride))))
      (local.set $v (f32x4.splat (f32.load (i32.add (local.get $vals) (i32.shl (local.get $j) (i32.const 2))))))
      (local.set $c (i32.const 0))
      (block $done (loop $cols
        (br_if $done (i32.ge_u (local.get $c) (local.get $stride)))
        (v128.store (i32.add (local.get $acc) (local.get $c))
          (f32x4.add (v128.load (i32.add (local.get $acc) (local.get $c))) (f32x4.mul (v128.load (i32.add (local.get $row) (local.get $c))) (local.get $v))))
        (local.set $c (i32.add (local.get $c) (i32.const 16)))
        (br $cols)))
      (local.set $j (i32.add (local.get $j) (i32.const 1)))
      (br $rows)))))

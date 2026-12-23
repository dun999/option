pragma circom 2.1.6;
include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";

// price and asset amounts have six fractional digits. One order per salt.
template Terms(){
 signal input t[9]; // index, put, strike, quantity, premium, cap, buyerKey, sellerKey, salt
 signal input expiry;
 signal input deadline;
 signal output id;
 t[1]*(t[1]-1)===0;
 component valid = LessThan(6);
 _ <== Num2Bits(5)(t[0]);
 valid.in[0]<==t[0]; valid.in[1]<==25; valid.out===1;
 signal bad[4];
 for(var i=2;i<6;i++){
   _ <== Num2Bits(58)(t[i]);
   bad[i-2] <== IsZero()(t[i]); bad[i-2]===0;
 }
 signal ok <== LessThan(58)([t[4],t[5]]); ok===1;
 signal same <== IsEqual()([t[6],t[7]]); same===0;
 _ <== Num2Bits(248)(t[8]-(1<<128));
 signal details <== Poseidon(6)([t[0],t[1],t[2],t[3],t[4],t[5]]);
 id <== Poseidon(6)([details,t[6],t[7],t[8],expiry,deadline]);
}
template Spend(){
 signal input secret;
 signal input value;
 signal input salt;
 signal input ring[4];
 signal output nullifier;
 _ <== Num2Bits(60)(value);
 signal owner <== Poseidon(1)([secret]);
 signal note <== Poseidon(3)([owner,salt,value]);
 signal left <== (ring[0]-note)*(ring[1]-note);
 signal right <== (ring[2]-note)*(ring[3]-note);
 left*right===0;
 nullifier <== Poseidon(2)([secret,note]);
}

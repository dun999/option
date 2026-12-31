pragma circom 2.1.6;
include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";

// Prices and amounts have six fractional digits. The ID commits to every term.
template Terms(){
 signal input t[9]; // market, put, strike, quantity, premium, cap, buyerKey, sellerKey, salt
 signal input expiry;
 signal input deadline;
 signal output details;
 signal output id;
 signal output payoutSalt;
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
 details <== Poseidon(6)([t[0],t[1],t[2],t[3],t[4],t[5]]);
 id <== Poseidon(6)([details,t[6],t[7],t[8],expiry,deadline]);
 // Only the traders know the salt. Without it, a public key and a public ID
 // would let anyone guess a payout by trying every amount.
 payoutSalt <== Poseidon(2)([t[8],id]);
}

// Both traders' notes for one split of the premium and the collateral.
template Payouts(){
 signal input t[9];
 signal input salt;
 signal input payout;
 signal output buyer;
 signal output seller;
 _ <== Num2Bits(60)(payout);
 signal rest <== t[4]+t[5]-payout;
 _ <== Num2Bits(60)(rest);
 buyer <== Poseidon(3)([t[6],salt,payout]);
 seller <== Poseidon(3)([t[7],salt,rest]);
}

template MerkleRoot(levels){
 signal input leaf;
 signal input index;
 signal input siblings[levels];
 signal output root;
 signal bits[levels] <== Num2Bits(levels)(index);
 signal node[levels+1];
 signal left[levels];
 node[0] <== leaf;
 for(var i=0;i<levels;i++){
   left[i] <== node[i]+bits[i]*(siblings[i]-node[i]);
   node[i+1] <== Poseidon(2)([left[i],node[i]+siblings[i]-left[i]]);
 }
 root <== node[levels];
}

// Spend one or two notes from the tree. A note worth nothing needs no place in
// it, so a wallet with one note fills the second slot with an empty one.
template Spend(levels){
 signal input root;
 signal input secret[2];
 signal input value[2];
 signal input salt[2];
 signal input index[2];
 signal input siblings[2][levels];
 signal output nullifier[2];
 signal output total;
 signal owner[2];
 signal note[2];
 signal actual[2];
 for(var i=0;i<2;i++){
   _ <== Num2Bits(60)(value[i]);
   owner[i] <== Poseidon(1)([secret[i]]);
   note[i] <== Poseidon(3)([owner[i],salt[i],value[i]]);
   actual[i] <== MerkleRoot(levels)(note[i],index[i],siblings[i]);
   value[i]*(actual[i]-root)===0;
   nullifier[i] <== Poseidon(2)([secret[i],note[i]]);
 }
 total <== value[0]+value[1];
}

// The secret behind the key of one side.
template Holder(){
 signal input t[9];
 signal input side;
 signal input secret;
 side*(side-1)===0;
 signal held <== t[6]+side*(t[7]-t[6]);
 signal owner <== Poseidon(1)([secret]);
 owner===held;
}

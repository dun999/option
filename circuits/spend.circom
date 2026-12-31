pragma circom 2.1.6;
include "common.circom";
// Turn up to two notes into two new notes and a public amount. This withdraws,
// merges and splits notes, and pays for a position. The context binds the proof
// to one recipient or one position.
template Pay(){
 signal input root;
 signal input amount;
 signal input context[2];
 signal input secret[2];
 signal input value[2];
 signal input salt[2];
 signal input index[2];
 signal input siblings[2][20];
 signal input outKey[2];
 signal input outSalt[2];
 signal input outValue[2];
 signal output nullifier[2];
 signal output note[2];
 signal total;
 (nullifier,total) <== Spend(20)(root,secret,value,salt,index,siblings);
 _ <== Num2Bits(60)(amount);
 for(var i=0;i<2;i++){
   _ <== Num2Bits(60)(outValue[i]);
   _ <== Num2Bits(128)(context[i]);
   note[i] <== Poseidon(3)([outKey[i],outSalt[i],outValue[i]]);
 }
 total===amount+outValue[0]+outValue[1];
}
component main {public [root,amount,context]}=Pay();

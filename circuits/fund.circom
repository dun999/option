pragma circom 2.1.6;
include "common.circom";
// One trader's side of an opening: spend notes that cover the premium or the
// collateral, and keep the change.
template Fund(){
 signal input t[9];
 signal input expiry;
 signal input deadline;
 signal input side;
 signal input root;
 signal input secret[2];
 signal input value[2];
 signal input salt[2];
 signal input index[2];
 signal input siblings[2][20];
 signal input changeKey;
 signal input changeSalt;
 signal output id;
 signal output nullifier[2];
 signal output change;
 signal details; signal payoutSalt; signal total;
 (details,id,payoutSalt) <== Terms()(t,expiry,deadline);
 (nullifier,total) <== Spend(20)(root,secret,value,salt,index,siblings);
 side*(side-1)===0;
 signal rest <== total-t[4]-side*(t[5]-t[4]);
 _ <== Num2Bits(60)(rest);
 change <== Poseidon(3)([changeKey,changeSalt,rest]);
}
component main {public [expiry,deadline,side,root]}=Fund();

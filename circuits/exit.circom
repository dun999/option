pragma circom 2.1.6;
include "common.circom";
template Exit(){
 signal input secret;
 signal input value;
 signal input salt;
 signal input ring[4];
 signal input recipient[2];
 signal output nullifier;
 nullifier <== Spend()(secret,value,salt,ring);
 for (var i=0;i<2;i++) { _ <== Num2Bits(128)(recipient[i]); }
}
component main {public [value,ring,recipient]}=Exit();

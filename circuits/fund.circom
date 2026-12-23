pragma circom 2.1.6;
include "common.circom";
template Fund(){
 signal input t[9];
 signal input expiry;
 signal input deadline;
 signal input side;
 signal input secret;
 signal input value;
 signal input salt;
 signal input ring[4];
 signal input changeKey;
 signal input changeSalt;
 signal output id;
 signal output nullifier;
 signal output change;
 id <== Terms()(t,expiry,deadline);
 nullifier <== Spend()(secret,value,salt,ring);
 side*(side-1)===0;
 _ <== Num2Bits(128)(changeSalt);
 signal rest <== value-t[4]-side*(t[5]-t[4]);
 _ <== Num2Bits(60)(rest);
 change <== Poseidon(3)([changeKey,changeSalt,rest]);
}
component main {public [expiry,deadline,side,ring]}=Fund();

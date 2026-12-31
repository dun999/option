pragma circom 2.1.6;
include "common.circom";
// One trader's consent to end a trade early at an agreed payout. The contract
// needs both, for the same two payout notes.
template Close(){
 signal input t[9];
 signal input expiry;
 signal input deadline;
 signal input secret;
 signal input payout;
 signal input side;
 signal input until;
 signal output id;
 signal output buyer;
 signal output seller;
 signal details; signal salt;
 (details,id,salt) <== Terms()(t,expiry,deadline);
 Holder()(t,side,secret);
 _ <== Num2Bits(64)(until);
 (buyer,seller) <== Payouts()(t,salt,payout);
}
component main {public [side,until]}=Close();

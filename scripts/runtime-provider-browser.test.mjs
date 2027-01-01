#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { BINANCE_TOKEN_MARKET_OPERATIONS } from "../src/sdk/binanceTokenPolicy.mjs";
const ROOT=process.cwd();
const packageDirIndex=process.argv.indexOf('--package-dir');
if(packageDirIndex>=0 && !process.argv[packageDirIndex+1])throw new Error('Pass the unpacked runtime directory after --package-dir.');
const packaged=process.argv.includes('--package')||packageDirIndex>=0;
const packageDir=path.resolve(ROOT,packageDirIndex>=0?process.argv[packageDirIndex+1]:'dist/vault-runtime');
const providerEntrypoint=packaged?path.join(packageDir,'host-client.js'):'./src/sdk/runtime';
const walletRuntimeEntrypoint=packaged?providerEntrypoint:'./src/sdk/useFlapWalletRuntime';
const sdkEntrypoint=packaged?path.join(packageDir,'sdk.js'):'./src/sdk/runtimeStore';
const miniAppEntrypoint=packaged?sdkEntrypoint:'./src/sdk/miniAppRuntime';
const imageEntrypoint=packaged?path.join(packageDir,'ui.js'):'./src/ui/IpfsImage';
const textEntrypoint=packaged?imageEntrypoint:'./src/ui/IpfsText';
function fixtureCid(bytes) {
 const data=Buffer.concat([Buffer.from([1,0x55,0x12,0x20]),createHash('sha256').update(bytes).digest()]);
 let bits=0,value=0,result='b';
 for(const byte of data){value=(value<<8)|byte;bits+=8;while(bits>=5){result+='abcdefghijklmnopqrstuvwxyz234567'[(value>>>(bits-5))&31];bits-=5;}}
 if(bits)result+='abcdefghijklmnopqrstuvwxyz234567'[(value<<(5-bits))&31];
 return result;
}
const { build }=createRequire(import.meta.resolve("tsup"))("esbuild");
const tmp=await mkdtemp(path.join(os.tmpdir(),"flap-runtime-provider-"));
let browser;
try {
 const entry=`import * as React from "react";
import {createRoot} from "react-dom/client";
import {VaultRuntimeProvider} from ${JSON.stringify(providerEntrypoint)};
import {useFlapWalletRuntime,prepareFlapWalletSession} from ${JSON.stringify(walletRuntimeEntrypoint)};
import {useFlapSdk} from ${JSON.stringify(sdkEntrypoint)};
import {MiniAppRuntimeProvider,useMiniAppSdk} from ${JSON.stringify(miniAppEntrypoint)};
import {IpfsImage} from ${JSON.stringify(imageEntrypoint)};
import {IpfsText} from ${JSON.stringify(textEntrypoint)};
import {ContractFunctionRevertedError,decodeFunctionResult,encodeErrorResult,encodeFunctionResult,keccak256,parseAbi} from "viem";
const a=(i)=>'0x'+i.toString(16).padStart(40,'0');
const state={user:a(9),chain:56,sends:0,changeOnSimulation:false,simulations:0,target:a(5),receiptStatus:'success',receiptCalls:[],legacyWaits:0};
const receiptClient=(chainId)=>({getTransactionReceipt:async({hash})=>{state.receiptCalls.push({chainId,hash});return{transactionHash:hash,status:state.receiptStatus,blockNumber:100n,logs:[{data:'0x01',topics:[]}]};},waitForTransactionReceipt:async()=>{state.legacyWaits++;throw new Error('The legacy receipt waiter must not be called.');}});
const client={...receiptClient(56),getChainId:async()=>56,getBlockNumber:async()=>100n,getCode:async()=>"0x6000",getGasPrice:async()=>1n,
 readContract:async({functionName})=>functionName==='poolOf'?state.target:state.user,
 simulateContract:async()=>{if(state.changeOnSimulation && ++state.simulations % 2 === 0)state.user=a(8);return{result:1n};}};
const walletClient={getAddresses:async()=>[state.user],getChainId:async()=>state.chain,writeContract:async()=>{state.sends++;return a(20);}};
globalThis.env={state,client,walletClient,clients:{56:client,97:receiptClient(97)}};
const manifest={artifactId:'test',i18n:['en'],match:{bindings:[{chainId:56,factoryAddress:a(1),resolvedContracts:[{id:'position',label:'nft',resolver:'function poolOf(uint256 id) view returns(address)',allow:['function claim(uint256 amount)','function execute(address,uint256,bytes,uint8) payable returns(bytes)'],checks:[{kind:'owner',target:'resolved'}]}]}]}};
globalThis.hostManifest=manifest;
let context={chainId:56,factoryAddress:a(1),vaultAddress:a(2),tokenAddress:a(3),host:{taxInfo:{quoteToken:a(4)}}};
globalThis.hostContext=context;
const i18n={en:{}};
globalThis.prepareWallet=()=>prepareFlapWalletSession(globalThis.walletConfig);
function Probe(){globalThis.sdk=useFlapSdk();globalThis.walletRuntime=useFlapWalletRuntime({connect:()=>{},walletSession:env.walletSession});React.useEffect(()=>{globalThis.providerRenders=(globalThis.providerRenders||0)+1;});return globalThis.ipfsProps?React.createElement('div',{id:'ipfs-content'},React.createElement(IpfsText,{cid:ipfsProps.textCid,...ipfsProps.textOverrides}),React.createElement(IpfsImage,{cid:ipfsProps.imageCid,alt:'post',...ipfsProps.imageOverrides})):null;}
const root=createRoot(document.getElementById('root'));
globalThis.renderProvider=(nextContext=context)=>{context=nextContext;globalThis.hostContext=context;root.render(React.createElement(VaultRuntimeProvider,{manifest,i18n,runtimeContext:context},React.createElement(Probe)));};
globalThis.rerenderProvider=async(nextContext=context)=>{const before=globalThis.providerRenders;renderProvider(nextContext);while(globalThis.providerRenders===before)await new Promise(requestAnimationFrame);};
globalThis.readOwner=(read=sdk.readContract,address=context.host.taxInfo.quoteToken,extra={})=>read({address,abi:parseAbi(['function owner() view returns(address)']),functionName:'owner',...extra});
globalThis.encodeOwner=(owner)=>encodeFunctionResult({abi:parseAbi(['function owner() view returns(address)']),functionName:'owner',result:owner});
globalThis.testWrite=async()=>{const handle=await sdk.resolveContract('position',[1n]);const prepared=await sdk.simulateContract({contract:handle,abi:parseAbi(['function claim(uint256 amount)']),functionName:'claim',args:[1n]});return sdk.writeContract(prepared.request);};
globalThis.testVaultAssembly=async(chainId,fullProfile=true,v13=false)=>{
 const hex=(byte,length)=>'0x'+byte.repeat(length);
 const projectB=hex('bb',32);
 const taxFactory=a(31),businessFactory=a(32),vaultA=a(33),vaultB=a(34),tokenA=a(35),tokenB=a(36),runtimeA=a(37),runtimeB=a(38),implementation=a(39);
 const runtimeBeacon=a(40),taxBeacon=a(41),taxImplementation=a(42),upgradedImplementation=a(43);
 const manifestSha256='a'.repeat(64),componentSha256='b'.repeat(64);
 const pin={kind:'immutable',codeHash:keccak256('0x6000')};
 const beaconPin=(beacon,implementation)=>({kind:'eip1967-beacon',codeHash:pin.codeHash,beacon,implementation,
  beaconCodeHash:keccak256('0x6002'),implementationCodeHash:keccak256('0x6001')});
 const approval={chainId,manifestSha256,componentSha256,taxFactory,businessFactory,businessFactoryCode:pin,
  taxVaultCode:beaconPin(taxBeacon,taxImplementation),runtimeCode:beaconPin(runtimeBeacon,implementation),revealValueWei:2_000_000_000_000_000n,
  ...(fullProfile?{tokenSpending:{tokenCode:pin,maxApprovalWei:100n}}:{})};
 const host={verifiedManifestSha256:manifestSha256,verifiedComponentSha256:componentSha256,approval};
 const resolver='function businessVault() view returns (address)';
 const writes=['function commitTapeout(bytes32 commitment)','function revealTapeout(address receiver,uint256[5] sortedIds,bytes netlist,bytes32 userNonce,bytes32 salt) payable returns (uint256 minerId)'];
 const verifyMethod='function verifyMiner(uint256 id) returns (bool)';
 const approvalMethod='function approve(address spender,uint256 amount) returns (bool)';
 const legacyFollowUpMethods=[
  ['createFarm','function createFarm(string name,uint256 expectedBurnCost,string logoCID) returns (uint256)',['Test Farm',20n,'']],
  ['upgradeFarm','function upgradeFarm(uint256 id)',[2n]],
  ['joinFarm','function joinFarm(uint256 id,uint256 farmId)',[1n,2n]],
  ['openFarmStake','function openFarmStake(uint256 tier,uint256 farmId) returns (uint256)',[1n,2n]],
  ['openFarmStakeAmount','function openFarmStakeAmount(uint256 tier,uint256 farmId,uint256 amount) returns (uint256)',[1n,2n,40n]],
  ['buyFuel','function buyFuel(uint256 id,uint256 tier,uint256 durationIndex,uint256 maximumCost) returns (uint256)',[1n,2n,3n,30n]],
  ['claimMiner','function claimMiner(uint256 id) returns (uint256)',[1n]],
  ['claimMany','function claimMany(uint256[] minerIds) returns ((address token,address account,uint256[] ids,uint256[] amounts,uint256 total,uint256 positiveCount,uint64 asOf,bool complete,uint64 nextExpiry,uint256 asOfBlock))',[[1n]]],
  ['claimStakePrincipal','function claimStakePrincipal(uint256 id) returns (uint256)',[1n]],
  ['claimStakeReward','function claimStakeReward(uint256 id) returns (uint256)',[1n]],
  ['claimFarmProduction','function claimFarmProduction(uint256 id) returns (uint256)',[1n]],
  ['claimRewards','function claimRewards(address account,uint256[] miners,uint256[] stakes,uint256[] farms) returns ((address token,address account,(uint256[] ids,uint256[] amounts,uint256 total) miners,(uint256[] ids,uint256[] amounts,uint256 total) stakes,(uint256[] ids,uint256[] amounts,uint256 total) farms,uint256 total,uint256 positiveCount,uint256 asOfBlock,uint64 asOf,bool complete,uint64 nextExpiry))',[a(9),[1n],[1n],[1n]]],
  ['exitFarm','function exitFarm(uint256 id)',[1n]],
 ];
 const farmCode=hex('42',8);
 const claimIds=Array.from({length:20},(_,index)=>BigInt(index+1));
 const claimOutputExtension=',uint256[] minerBurnAmounts,uint256[] minerPayoutWads,uint256 totalMinerBurn))';
 const v13FollowUpMethods=[
  ...legacyFollowUpMethods.map(([name,method,args])=>{
   if(name==='joinFarm')return [name,'function joinFarm(uint256 id,bytes8 code)',[1n,farmCode]];
   if(name==='claimMany'||name==='claimRewards'){
    const inputs=name==='claimRewards'?[a(9),claimIds,[21n],[22n]]:args;
    const abi=name==='claimMany'?method.replace('uint256[] ids,','uint256[] minerIds,'):method;
    return [name,abi.slice(0,-2)+claimOutputExtension,inputs];
   }
   return [name,method,args];
  }),
  ['claimBurnPowerReward','function claimBurnPowerReward(uint256 farmId) returns (uint256)',[2n]],
  ['checkpoint','function checkpoint(uint256 maxSteps) returns (bool complete,uint64 asOf)',[200n]],
  ['checkpointFarmStats','function checkpointFarmStats(uint256 id,uint256 maxSteps) returns (bool complete,uint64 asOf)',[2n,100n]],
  ['clearExpiredTapeout','function clearExpiredTapeout(address designer,bytes32 commitment)',[a(8),hex('12',32)]],
  ['openFarmStakeWithProof','function openFarmStakeWithProof(uint256 tier,bytes8 code,uint256 amount,uint256 minPower,bytes proof) returns (uint256)',[1n,farmCode,40n,2n,'0x']],
  ['burnForFarmPower','function burnForFarmPower(bytes8 code,uint256 amount,uint256 minPower,bytes proof) returns (uint256)',[farmCode,35n,2n,'0x123456']],
 ];
 const followUpMethods=v13?v13FollowUpMethods:legacyFollowUpMethods;
 if(fullProfile)writes.push(verifyMethod,approvalMethod,...followUpMethods.map(([,method])=>method));
 const vaultAssemblyManifest={...manifest,match:{bindings:[{chainId,factoryAddress:taxFactory,
  externalContracts:[{address:runtimeA,label:'reviewed read'}],resolvedContracts:[{id:'vault-assembly-v1',label:'vault',resolver,allow:writes}]}]}};
 const sends=[];
 const resolverReads=[];
 const claimReceipts={};
 const checkpointReverts={};
 const failures={};
 const denied=async(key,action)=>{try{await action();failures[key]='allowed';}catch(error){failures[key]=error.message;}};
 const transactionReceipts=new Map();
 const receiptRequests=[];
 const balanceAbi=parseAbi(['function balanceOf(address account) view returns (uint256)']);
 const claimMethods=new Set(['claimMiner','claimMany','claimStakePrincipal','claimStakeReward','claimFarmProduction','claimRewards','claimBurnPowerReward']);
 let upgradeAfterSimulation=false,swapped=false,upgraded=false,changedCode=false;
 let allowance=0n,approvalResult=true,changeTokenAfterSimulation=false,changedToken=false,runtimeToken=tokenA;
 const checkpointErrorAbi=parseAbi(['error CheckpointRequired(uint256 fixtureStep)']);
 const checkpointErrorData=encodeErrorResult({abi:checkpointErrorAbi,errorName:'CheckpointRequired',args:[42n]});
 let tokenBalance=0n,nextReceiptStatus='success',changeWalletAfterSimulation=false,changeChainAfterSimulation=false,requireCheckpoint=false;
 const claimGroup=(ids)=>({ids,amounts:ids.map(()=>3n),total:BigInt(ids.length)*3n});
 const burnDetails=(ids)=>v13?{
  minerBurnAmounts:ids.map(()=>2n),minerPayoutWads:ids.map(()=>5n),totalMinerBurn:BigInt(ids.length)*2n,
 }:{};
 const simulationResult=(functionName,args)=>{
  if(functionName==='approve')return approvalResult;
  if(functionName==='verifyMiner')return true;
  if(functionName==='claimMany'){
   const group=claimGroup(args[0]);
   return {token:tokenA,account:state.user,minerIds:group.ids,amounts:group.amounts,total:group.total,
    positiveCount:BigInt(group.ids.length),asOf:100n,complete:true,nextExpiry:0n,asOfBlock:100n,...burnDetails(group.ids)};
  }
  if(functionName==='claimRewards'){
   const [miners,stakes,farms]=args.slice(1).map(claimGroup);
   return {token:tokenA,account:args[0],miners,stakes,farms,total:miners.total+stakes.total+farms.total,
    positiveCount:BigInt(miners.ids.length+stakes.ids.length+farms.ids.length),asOfBlock:100n,
    asOf:100n,complete:true,nextExpiry:0n,...burnDetails(miners.ids)};
  }
  if(functionName==='checkpoint'||functionName==='checkpointFarmStats')return [false,100n];
  return claimMethods.has(functionName)?3n:1n;
 };
 state.chain=chainId;
 state.user=a(9);
 const expectedBlock=()=>upgraded?101n:100n;
 env.client={...client,...receiptClient(chainId),getTransactionReceipt:async({hash})=>{
  receiptRequests.push({chainId,hash});
  const receipt=transactionReceipts.get(hash);
  if(!receipt)throw new Error('unknown-assembly-transaction');
  return receipt;
 },getChainId:async()=>chainId,getBlockNumber:async(options)=>{
  if(options?.cacheTime!==0)throw new Error('cached-assembly-block-number');
  return expectedBlock();
 },getCode:async({address,blockNumber})=>{
  if(blockNumber!==expectedBlock())throw new Error('unpinned-code-read');
  if(address===runtimeBeacon||address===taxBeacon)return '0x6002';
  if(address===implementation)return changedCode?'0x6003':'0x6001';
  if(address===taxImplementation||address===upgradedImplementation)return '0x6001';
  if(address===tokenA && changedToken)return '0x6003';
  return '0x6000';
 },getStorageAt:async({address,slot,blockNumber})=>{
  if(blockNumber!==expectedBlock()||slot!=='0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50')throw new Error('wrong-beacon-slot');
  const beacon=address===vaultA||address===vaultB?taxBeacon:runtimeBeacon;
  return '0x'+beacon.slice(2).padStart(64,'0');
 },
 readContract:async({address,args,functionName,blockNumber})=>{
  if(blockNumber!==expectedBlock())throw new Error('unpinned-contract-read');
  if(functionName==='businessVault')resolverReads.push({address,args:args??[]});
  if(address===vaultA||address===vaultB)return ({businessVault:address===vaultA&&!swapped?runtimeA:runtimeB,businessFactory,taxFactory,taxToken:address===vaultA?tokenA:tokenB})[functionName];
  if(functionName==='implementation'&&address===taxBeacon)return taxImplementation;
  if(functionName==='implementation'&&address===runtimeBeacon)return upgraded?upgradedImplementation:implementation;
  if(functionName==='taxVault')return address===runtimeA?vaultA:vaultB;
  if(functionName==='runtimeState'&&address===runtimeA)return {token:runtimeToken};
  if(functionName==='allowance'&&address===tokenA&&args[0]===state.user&&args[1]===runtimeA)return allowance;
  if(functionName==='balanceOf'&&address===tokenA&&args[0]===state.user)return tokenBalance;
  throw new Error('unexpected fixture query: '+functionName);
 },simulateContract:async({abi,functionName,args})=>{
  if(upgradeAfterSimulation)upgraded=true;
  if(changeTokenAfterSimulation)changedToken=true;
  if(changeWalletAfterSimulation)state.user=a(8);
  if(changeChainAfterSimulation)state.chain=chainId===56?97:56;
  if(requireCheckpoint&&functionName==='claimMany'){
   throw new ContractFunctionRevertedError({abi,data:checkpointErrorData,functionName});
  }
  const result=simulationResult(functionName,args);
  if(v13&&['claimMany','claimRewards','checkpoint','checkpointFarmStats'].includes(functionName)){
   const data=encodeFunctionResult({abi,functionName,result});
   return {result:decodeFunctionResult({abi,functionName,data})};
  }
  return {result};
 }};
 env.walletClient={...walletClient,writeContract:async(request)=>{
  sends.push({target:request.address,functionName:request.functionName,value:String(request.value??0n)});
  const status=nextReceiptStatus;
  nextReceiptStatus='success';
  if(status==='success'){
   if(request.functionName==='approve')allowance=request.args[1];
   if(claimMethods.has(request.functionName)){
    const result=simulationResult(request.functionName,request.args);
    tokenBalance+=typeof result==='bigint'?result:result.total;
   }
  }
  const hash='0x'+sends.length.toString(16).padStart(64,'0');
  transactionReceipts.set(hash,{transactionHash:hash,status,blockNumber:100n,logs:[]});
  return hash;
 }};
 const renderAssembly=async(vaultAssembly)=>{
  const before=globalThis.providerRenders;
  root.render(React.createElement(VaultRuntimeProvider,{manifest:vaultAssemblyManifest,i18n,
   runtimeContext:{chainId,factoryAddress:taxFactory,vaultAddress:vaultA,tokenAddress:tokenA},vaultAssembly},React.createElement(Probe)));
  while(globalThis.providerRenders===before)await new Promise(requestAnimationFrame);
 };
 await renderAssembly(undefined);
 await denied('missingApproval',()=>sdk.resolveContract('vault-assembly-v1',[]));
 await renderAssembly({...host,verifiedManifestSha256:'c'.repeat(64)});
 await denied('manifestDigestMismatch',()=>sdk.resolveContract('vault-assembly-v1',[]));
 await renderAssembly({...host,verifiedComponentSha256:'c'.repeat(64)});
 await denied('componentDigestMismatch',()=>sdk.resolveContract('vault-assembly-v1',[]));
 await renderAssembly({...host,approval:{...approval,chainId:chainId===56?97:56}});
 await denied('otherChainApproval',()=>sdk.resolveContract('vault-assembly-v1',[]));
 if(fullProfile){
  await renderAssembly({...host,approval:{...approval,tokenSpending:undefined}});
  const unapproved=await sdk.resolveContract('vault-assembly-v1',[]);
  await denied('tokenSpendingUnapproved',()=>sdk.writeContract({contract:unapproved,abi:parseAbi([approvalMethod]),functionName:'approve',args:[runtimeA,50n]}));
 }
 await renderAssembly(host);
 const beforeResolvers=resolverReads.length;
 const [contract,parallelContract]=await Promise.all([
  sdk.resolveContract('vault-assembly-v1',[]),
  sdk.resolveContract('vault-assembly-v1',[]),
 ]);
 const concurrentResolverReads=resolverReads.length-beforeResolvers;
 const repeatedContract=await sdk.resolveContract('vault-assembly-v1',[]);
 const completedResolverReads=resolverReads.length-beforeResolvers-concurrentResolverReads;
 const abi=parseAbi(writes);
 const commit={contract,abi,functionName:'commitTapeout',args:[hex('42',32)]};
 const reveal={contract,abi,functionName:'revealTapeout',args:[a(9),[1n,2n,3n,4n,5n],hex('11',35),hex('22',32),hex('33',32)],value:approval.revealValueWei};
 const verify={contract,abi:parseAbi([verifyMethod]),functionName:'verifyMiner',args:[1n]};
 const changed=await sdk.simulateContract(commit);
 changed.request.abi[0].inputs[0].type='uint256';
 await denied('mutatedAbi',()=>sdk.writeContract({...changed.request,args:[1n]}));
 const submit=async(request)=>{
  const claimsTokens=claimMethods.has(request.functionName);
  const balanceBefore=claimsTokens?await sdk.readContract({address:tokenA,abi:balanceAbi,functionName:'balanceOf',args:[state.user]}):0n;
  const simulated=await sdk.simulateContract(request);
  const hash=await sdk.writeContract(simulated.request);
  const status=(await sdk.waitForTx(hash)).status;
  if(!claimsTokens)return {result:simulated.result,status};
  const balanceAfter=await sdk.readContract({address:tokenA,abi:balanceAbi,functionName:'balanceOf',args:[state.user]});
  return {result:simulated.result,status,receivedTokenWei:balanceAfter-balanceBefore};
 };
 const commitReceipt=await submit(commit);
 const revealReceipt=await submit(reveal);
 const verifyReceipt=fullProfile?await submit(verify):undefined;
 if(fullProfile){
  const approve={contract,abi:parseAbi([approvalMethod]),functionName:'approve',args:[runtimeA,50n]};
  const requestFor=(name)=>{
   const [functionName,method,args]=followUpMethods.find(([functionName])=>functionName===name);
   return {contract,abi:parseAbi([method]),functionName,args};
  };
  await denied('approvalOtherSpender',()=>sdk.writeContract({...approve,args:[runtimeB,50n]}));
  await denied('approvalTokenOverride',()=>sdk.writeContract({...approve,address:tokenB}));
  await denied('approvalRaw',()=>sdk.writeContract({...approve,contract:undefined,address:tokenA}));
  await denied('approvalOverCap',()=>sdk.writeContract({...approve,args:[runtimeA,101n]}));
  await denied('approvalValue',()=>sdk.writeContract({...approve,value:1n}));
  runtimeToken=tokenB;
  await denied('approvalTokenMismatch',()=>sdk.writeContract(approve));
  await denied('claimTokenMismatch',()=>sdk.writeContract(requestFor('claimMiner')));
  runtimeToken=tokenA;
  approvalResult=false;
  await denied('approvalFalseSimulation',()=>sdk.simulateContract(approve));
  await denied('approvalFalse',()=>sdk.writeContract(approve));
  approvalResult=true;
  changeTokenAfterSimulation=true;
  await denied('approvalTokenCodeChanged',()=>sdk.writeContract(approve));
  changeTokenAfterSimulation=false;
  changedToken=false;
  await submit(approve);
  allowance=101n;
  await denied('existingAllowanceOverCap',()=>sdk.writeContract(requestFor('openFarmStake')));
  await denied('upgradeAllowanceOverCap',()=>sdk.writeContract(requestFor('upgradeFarm')));
  allowance=50n;
  await denied('farmBurnCostOverCap',()=>sdk.writeContract({...requestFor('createFarm'),args:['Test Farm',101n,'']}));
  await denied('nonzeroFarmValue',()=>sdk.writeContract({...requestFor('joinFarm'),value:1n}));
  await denied('otherProjectFarmOverride',()=>sdk.writeContract({...requestFor('joinFarm'),address:runtimeB}));
  await denied('stakeAmountOverCap',()=>sdk.writeContract({...requestFor('openFarmStakeAmount'),args:[1n,2n,101n]}));
  await denied('fuelCostOverCap',()=>sdk.writeContract({...requestFor('buyFuel'),args:[1n,2n,3n,101n]}));
  await denied('claimForOther',()=>sdk.writeContract({...requestFor('claimRewards'),args:[a(8),[1n],[],[]]}));
  if(v13){
   const [,,joinArgs]=v13FollowUpMethods.find(([name])=>name==='joinFarm');
   const [,legacyJoinAbi]=legacyFollowUpMethods.find(([name])=>name==='joinFarm');
   const oversized=[...claimIds,21n];
   const invalidWrites=[
    ['legacyJoin',{...requestFor('joinFarm'),abi:parseAbi([legacyJoinAbi]),args:[1n,2n]}],
    ['joinCodeTooShort',{...requestFor('joinFarm'),args:[joinArgs[0],hex('42',7)]}],
    ['checkpointZero',{...requestFor('checkpoint'),args:[0n]}],
    ['checkpointOverCap',{...requestFor('checkpoint'),args:[201n]}],
    ['farmCheckpointOverCap',{...requestFor('checkpointFarmStats'),args:[2n,101n]}],
    ['clearWithValue',{...requestFor('clearExpiredTapeout'),value:1n}],
    ['stakeOverCap',{...requestFor('openFarmStakeWithProof'),args:[1n,farmCode,101n,2n,'0x']}],
    ['burnOverCap',{...requestFor('burnForFarmPower'),args:[farmCode,101n,2n,'0x']}],
    ['stakeInsufficientAllowance',{...requestFor('openFarmStakeWithProof'),args:[1n,farmCode,51n,2n,'0x']}],
    ['burnWithoutMinPower',{...requestFor('burnForFarmPower'),args:[farmCode,1n,0n,'0x']}],
    ['minerBatchTooLarge',{...requestFor('claimMany'),args:[oversized]}],
    ['stakeBatchTooLarge',{...requestFor('claimRewards'),args:[a(9),[],oversized,[]]}],
    ['farmBatchTooLarge',{...requestFor('claimRewards'),args:[a(9),[],[],oversized]}],
   ];
   for(const [name,request] of invalidWrites)await denied(name,()=>sdk.writeContract(request));

   requireCheckpoint=true;
   const claim=requestFor('claimMany');
   const guardedClaim={...claim,abi:[...claim.abi,...checkpointErrorAbi]};
   for(const method of ['simulateContract','writeContract']){
    try{
     await sdk[method](guardedClaim);
     checkpointReverts[method]='allowed';
    }catch(error){
     checkpointReverts[method]={errorName:error.data?.errorName,args:error.data?.args};
    }
   }
   requireCheckpoint=false;
  }
  for(const [functionName,method,args] of followUpMethods){
   const receipt=await submit({contract,abi:parseAbi([method]),functionName,args});
   if(v13||claimMethods.has(functionName))claimReceipts[functionName]=receipt;
  }
  nextReceiptStatus='reverted';
  claimReceipts.reverted=await submit(requestFor('claimMiner'));
  await denied('verifyValue',()=>sdk.writeContract({...verify,value:1n}));
  await denied('otherRuntimeOverride',()=>sdk.writeContract({...verify,address:runtimeB}));
  await denied('otherRuntimeRaw',()=>sdk.writeContract({...verify,contract:undefined,address:runtimeB}));
  changeWalletAfterSimulation=true;
  await denied('walletChangedAfterSimulation',()=>sdk.writeContract(verify));
  changeWalletAfterSimulation=false;
  state.user=a(9);
  changeChainAfterSimulation=true;
  await denied('chainChangedAfterSimulation',()=>sdk.writeContract(verify));
  changeChainAfterSimulation=false;
  state.chain=chainId;
 }else{
  await denied('undeclaredVerify',()=>sdk.writeContract(verify));
 }
 await denied('wrongProject',()=>sdk.resolveContract('vault-assembly-v1',[projectB]));
 swapped=true;
 await denied('otherRuntime',()=>sdk.resolveContract('vault-assembly-v1',[]));
 if(fullProfile)await denied('verifyOnSwappedRuntime',()=>sdk.writeContract(verify));
 swapped=false;
 await denied('wrongValue',()=>sdk.writeContract({...reveal,value:1n}));
 await denied('wrongLength',()=>sdk.writeContract({...reveal,args:reveal.args.map((arg,i)=>i===2?hex('11',34):arg)}));
 await denied('rawTarget',()=>sdk.writeContract({...reveal,contract:undefined,address:runtimeA}));
 await denied('forgedHandle',()=>sdk.writeContract({...reveal,contract:{...contract}}));
 changedCode=true;
 await denied('implementationCodeChanged',()=>sdk.writeContract(reveal));
 changedCode=false;
 upgradeAfterSimulation=true;
 await denied('upgradedAfterSimulation',()=>sdk.writeContract(fullProfile?verify:reveal));
 return {failures,sends,runtimeA,tokenA,vaultA,user:a(9),resolverReads,receiptRequests,tokenBalance,
  sharedResolution:{concurrentResolverReads,completedResolverReads,distinctHandles:contract!==parallelContract&&contract!==repeatedContract},
  claimReceipts,checkpointReverts,commitReceipt,revealReceipt,verifyReceipt};
};
const miniAppRoot = createRoot(document.getElementById('mini-app-root'));
const miniAppManifest = { artifactId: 'app_binance-test', schemaVersion: 2, mode: 'mini-app', appModel: 'standalone', slug: 'binance-test', match: { bindings: [] } };
const guestSession = { isConnected: false, isAuthenticated: false, isLoading: false, connect() {}, async signIn() {} };
function MiniAppProbe() {
  globalThis.miniAppSdk = useMiniAppSdk();
  React.useEffect(() => { globalThis.miniAppRenders = (globalThis.miniAppRenders || 0) + 1; });
  return null;
}
globalThis.unmountMiniApp = () => miniAppRoot.unmount();
globalThis.renderMiniApp = async (endpoints, props) => {
  const before = globalThis.miniAppRenders || 0;
  miniAppRoot.render(React.createElement(MiniAppRuntimeProvider, {
    manifest: { ...miniAppManifest, endpoints }, session: guestSession, i18n: { locale: 'en', t: key => key }, notify: {}, ...props,
  }, React.createElement(MiniAppProbe)));
  while ((globalThis.miniAppRenders || 0) === before) await new Promise(requestAnimationFrame);
};
globalThis.renderProvider();`;
 const wagmi=`export const useAccount=()=>({address:globalThis.env.state.user,isConnected:true});
const config=globalThis.walletConfig={chains:[{id:56,name:"BNB"}]}; export const useConfig=()=>config;
export const useChainId=()=>globalThis.env.state.chain;
const connect=()=>{};const connectors=[];const disconnect=()=>{};const switchChainAsync=async()=>{};
export const useConnect=()=>({connect,connectors});export const useDisconnect=()=>({disconnect});
export const useSwitchChain=()=>({switchChainAsync,isPending:false});
export const usePublicClient=()=>globalThis.env.client;export const useWalletClient=()=>({data:globalThis.env.walletClient});
export const useBalance=()=>({data:undefined});`;
 const wagmiActions=`export const getAccount=()=>({address:globalThis.env.state.user,chainId:globalThis.env.state.chain,isConnected:true,status:globalThis.env.status??"connected",connector:globalThis.env.connector});
const watchers=new Set();
export const watchAccount=(_config,{onChange})=>{
 const env=globalThis.env;
 env.accountChanged=()=>{for(const event of [...watchers])event();};
 env.watchers=watchers;
 watchers.add(onChange);
 return()=>{watchers.delete(onChange);};
};
export const getPublicClient=(_config,{chainId})=>globalThis.env.clients[chainId];
export const getWalletClient=async()=>{globalThis.env.acquisitions=(globalThis.env.acquisitions??0)+1;await globalThis.env.waitForWallet?.();return globalThis.env.walletClient;};
export const switchChain=async()=>{};export const disconnect=()=>{};`;
 await build({absWorkingDir:ROOT,nodePaths:[path.join(ROOT,'node_modules')],stdin:{contents:entry,resolveDir:ROOT,sourcefile:'provider-harness.tsx',loader:'tsx'},outfile:path.join(tmp,'app.js'),bundle:true,format:'esm',platform:'browser',jsx:'automatic',plugins:[{name:'provider-fixtures',setup(b){b.onResolve({filter:/^wagmi(?:\/actions)?$/},({path})=>({path,namespace:'fixture'}));b.onResolve({filter:/^@\/src\/ui$/},()=>({path:'ui',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='wagmi'?wagmi:path==='wagmi/actions'?wagmiActions:'export const Alert=()=>null;',loader:'js'}));}}]});
 browser=await chromium.launch({headless:true});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 // Exercise the native Blob worker on a secure preview origin without external traffic.
 const previewOrigin = "https://preview.example.test";
 await page.context().route("**/*", route => route.abort());
 await page.route(previewOrigin + "/", route => route.fulfill({
   contentType: "text/html", body: '<div id="root"></div><div id="mini-app-root"></div><script type="module" src="/app.js"></script>',
 }));
 await page.route(previewOrigin + "/app.js", route => route.fulfill({ contentType: "text/javascript", path: path.join(tmp, "app.js") }));
 await page.goto(previewOrigin + "/");await page.waitForFunction(()=>globalThis.sdk);
 const identity=await page.evaluate(async()=>{const first=sdk;sdk.notify.info('test');await new Promise(r=>setTimeout(r,30));return sdk===first;});assert(identity,'Provider notification must not rebuild SDK when default policies are absent');
 const receipts=await page.evaluate(async()=>{
  const hash='0x'+'ab'.repeat(32);
  const vaultSuccess=await sdk.waitForTx(hash);
  const bridgeSuccess=await walletRuntime.waitForTx(97,hash);
  env.state.receiptStatus='reverted';
  const vaultReverted=await sdk.waitForTx(hash);
  const bridgeReverted=await walletRuntime.waitForTx(97,hash);
  env.state.receiptStatus='success';
  return{hash,vaultSuccess,bridgeSuccess,vaultReverted,bridgeReverted,calls:env.state.receiptCalls,legacyWaits:env.state.legacyWaits};
 });
 assert.deepEqual(receipts.vaultSuccess,{hash:receipts.hash,status:'success'});
 assert.deepEqual(receipts.vaultReverted,{hash:receipts.hash,status:'reverted'});
 for(const status of ['success','reverted'])assert.deepEqual(receipts[status==='success'?'bridgeSuccess':'bridgeReverted'],{hash:receipts.hash,status,blockNumber:100n,logs:[{data:'0x01',topics:[]}]});
 assert.deepEqual(receipts.calls,[56,97,56,97].map(chainId=>({chainId,hash:receipts.hash})),'Receipt polling must use each operation public client rather than the connected wallet chain');
 assert.equal(receipts.legacyWaits,0,'Both receipt bridges must avoid the legacy waiter');
 // Generate our own content-addressed fixtures through the actual SDK upload flow.
 const assets=new Map();let ipfsRequests=0;let unrelatedRequests=0;
 await page.route('**/api/runtime/upload',async route=>{
  const request=route.request();
  const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']}}).formData();
  const file=form.get('file');const body=Buffer.from(await file.arrayBuffer());const cid=fixtureCid(body);
  assets.set(cid,{body,contentType:file.type});await route.fulfill({json:{data:{cid}}});
 });
 await page.route('https://*.mypinata.cloud/ipfs/**',async route=>{
  ipfsRequests++;const cid=new URL(route.request().url()).pathname.split('/')[2];const asset=assets.get(cid);
  if(asset?.contentType==='image/png' && route.request().url().startsWith('https://flap.mypinata.cloud/') && !globalThis.firstImageFixture)globalThis.firstImageFixture=cid;
  if(cid===globalThis.firstImageFixture && route.request().url().startsWith('https://flap.mypinata.cloud/'))return route.fulfill({status:404});
  await route.fulfill(asset?{body:asset.body,contentType:asset.contentType,headers:{'access-control-allow-origin':'*'}}:{status:404});
 });
 await page.route('https://unrelated.example/**',route=>{unrelatedRequests++;return route.abort();});
 const uploaded=await page.evaluate(async()=>{
  const text='<img src=x onerror="globalThis.injected=true">你好 🌍';
  const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3e8AAAAASUVORK5CYII='),c=>c.charCodeAt(0));
  globalThis.pngFixture=png;
  const post=await sdk.uploadText(text);const image=await sdk.uploadImage(new Blob([png],{type:'image/png'}));
  globalThis.savedIpfsRead=sdk.readIpfsText;
  globalThis.ipfsProps={textCid:post.cid,imageCid:image.cid,textOverrides:{dangerouslySetInnerHTML:{__html:'<script>bad</script>'}},imageOverrides:{srcSet:'https://unrelated.example/image 1x'}};
  await rerenderProvider();
  return {text,textCid:post.cid,imageCid:image.cid};
 });
 await page.waitForSelector('[data-flap-ipfs-text-state="ready"]');
 await page.waitForFunction(()=>document.querySelector('#ipfs-content img')?.naturalWidth>0);
 assert.match(await page.locator('#ipfs-content img').getAttribute('src'),/^https:\/\/magenta-naval-penguin-822\.mypinata\.cloud\//);
 assert.equal(await page.locator('[data-flap-ipfs-text-state]').textContent(),uploaded.text);
 assert.equal(await page.locator('[data-flap-ipfs-text-state] img, [data-flap-ipfs-text-state] script').count(),0);
 assert.equal(await page.locator('#ipfs-content img').getAttribute('srcset'),null);
 assert.equal(await page.locator('#ipfs-content img').getAttribute('referrerpolicy'),'no-referrer');
 const second=await page.evaluate(async()=>{
  const post=await sdk.uploadText('Second post');
  const image=await sdk.uploadImage(new Blob([pngFixture,Uint8Array.of(1)],{type:'image/png'}));
  globalThis.ipfsProps={...ipfsProps,textCid:post.cid,imageCid:image.cid};await rerenderProvider();
  return {stable:savedIpfsRead===sdk.readIpfsText,cid:post.cid,text:await savedIpfsRead(post.cid)};
 });
 assert(second.stable,'IPFS reader must remain stable across host/UI updates');
 assert.equal(second.text,'Second post');
 await page.waitForFunction(()=>document.querySelector('[data-flap-ipfs-text-state]')?.textContent==='Second post');
 await page.waitForFunction(()=>document.querySelector('#ipfs-content img')?.naturalWidth>0);
 assert.match(await page.locator('#ipfs-content img').getAttribute('src'),/^https:\/\/flap\.mypinata\.cloud\//);
 const beforeInvalid=ipfsRequests;
 const rejectedIpfs=await page.evaluate(async()=>{try{await sdk.readIpfsText('https://unrelated.example/file');return false;}catch{return true;}});
 assert(rejectedIpfs);assert.equal(ipfsRequests,beforeInvalid);assert.equal(unrelatedRequests,0);
 await page.evaluate(async()=>{globalThis.ipfsProps=undefined;await rerenderProvider();});
 // FSI authorization comes from the host manifest, never the component's copy.
 const fsiRequestOrigins=[];
 for(const origin of ['https://bsc-debug.butterfly.army','https://fsi.taxed.fun','https://bsc-testnet-debug.butterfly.army']){
  await page.route(`${origin}/fsi/v1/**`, route=>{fsiRequestOrigins.push(new URL(route.request().url()).origin);return route.fulfill({json:{items:[],nextCursor:'a/b+c=='}});});
 }
 const fsi=await page.evaluate(async()=>{
  const saved=sdk.readFsi;
  sdk.context.manifest.endpoints='https://bsc-debug.butterfly.army/fsi/v1';
  let forged;try{await saved('by-key/account',{templateId:'G'});forged='allowed';}catch(e){forged=e.message;}
  hostManifest.endpoints='https://bsc-debug.butterfly.army/fsi/v1';
  await rerenderProvider({...hostContext});
  const rejectedPaths=[];
  for(const path of ['vault/%2e%2e/other/G','vault/.%2e/other/G','vault/%2E/G','%2e%2e/v1/other/G','vault/%2fG']){
   try{await saved(path);rejectedPaths.push('allowed');}catch(e){rejectedPaths.push(e.message);}
  }
  const result=await saved('by-key/account',{templateId:'G',cursor:'a/b+c=='});
  hostManifest.endpoints='https://fsi.taxed.fun/fsi/v1';
  await rerenderProvider({...hostContext});
  sdk.context.manifest.endpoints='https://bsc-debug.butterfly.army/fsi/v1';
  const newResult=await saved('by-key/account',{templateId:'G'});
  hostManifest.endpoints='https://bsc-testnet-debug.butterfly.army/fsi/v1';
  await rerenderProvider({...hostContext});
  sdk.context.manifest.endpoints='https://fsi.taxed.fun/fsi/v1';
  const testnetResult=await saved('by-key/account',{templateId:'G',cursor:'a/b+c=='});
  hostManifest.endpoints=['https://bsc-testnet-debug.butterfly.army/fsi/v1','https://bsc-debug.butterfly.army/fsi/v1'];
  await rerenderProvider({...hostContext});
  const legacyPreferredResult=await saved('by-key/account',{templateId:'G'});
  hostManifest.endpoints=['https://bsc-testnet-debug.butterfly.army/fsi/v1','https://bsc-debug.butterfly.army/fsi/v1','https://fsi.taxed.fun/fsi/v1'];
  await rerenderProvider({...hostContext});
  const preferredResult=await saved('by-key/account',{templateId:'G'});
  delete hostManifest.endpoints;
  await rerenderProvider({...hostContext});
  let revoked;try{await saved('by-key/account');revoked='allowed';}catch(e){revoked=e.message;}
  return {stable:saved===sdk.readFsi,forged,revoked,result,newResult,testnetResult,legacyPreferredResult,preferredResult,rejectedPaths};
 });
 assert(fsi.stable,'FSI callback must remain stable across host updates');
 assert.match(fsi.forged,/manifest.endpoints/);
 assert.match(fsi.revoked,/manifest.endpoints/);
 assert.deepEqual(fsi.result,{items:[],nextCursor:'a/b+c=='});
 assert.deepEqual(fsi.newResult,fsi.result);
 assert.deepEqual(fsi.testnetResult,fsi.result);
 assert.deepEqual(fsi.legacyPreferredResult,fsi.result);
 assert.deepEqual(fsi.preferredResult,fsi.result);
 fsi.rejectedPaths.forEach(message=>assert.match(message,/FSI path traversal/));
 assert.deepEqual(fsiRequestOrigins,['https://bsc-debug.butterfly.army','https://fsi.taxed.fun','https://bsc-testnet-debug.butterfly.army','https://bsc-debug.butterfly.army','https://fsi.taxed.fun'],'Retained reads must use the current host declaration and reject unauthorized requests before fetch');
 // The public market readers use the host-owned declarations on each SDK surface.
 const binanceRequests = [];
 const token = { chainId: 56, contractAddress: "0x55d398326f99059fF775485246999027B3197955" };
 const binanceQueries = {
   readBinanceTokenDynamicInfo: token,
   searchBinanceTokens: { keyword: "USDT", chainIds: "56,8453", orderBy: "volume24h" },
   readBinanceTokenMetadata: token,
   readBinanceTokenKlines: { ...token, interval: "1h", limit: 5 },
 };
 const binanceFixtures = {
   readBinanceTokenDynamicInfo: { price: "0.99877", volume24h: "1234.5678" },
   searchBinanceTokens: [{ chainId: "56", symbol: "USDT", price: "0.99877" }],
   readBinanceTokenMetadata: { symbol: "USDT", decimals: 18 },
   readBinanceTokenKlines: { decimals: 18, klineInfos: [[1, "1", "1", "1", "1", "0", 2]] },
 };
 const binanceEndpoints = Object.fromEntries(Object.entries(BINANCE_TOKEN_MARKET_OPERATIONS).map(([name, { url }]) => [url, name]));
 await page.route((url) => Object.hasOwn(binanceEndpoints, url.origin + url.pathname), (route) => {
   const request = route.request();
   const url = new URL(request.url());
   const name = binanceEndpoints[url.origin + url.pathname];
   binanceRequests.push({ name, method: request.method(), query: Object.fromEntries(url.searchParams) });
   return route.fulfill({ json: { code: "000000", data: binanceFixtures[name] }, headers: { "access-control-allow-origin": "*" } });
 });
 const binance = await page.evaluate(async ({ queries, endpoints }) => {
   const entries = Object.entries(queries);
   const readers = (surface) => entries.map(([name]) => surface[name]);
   async function readAll(reads) {
     const results = [];
     for (const [index, [, query]] of entries.entries()) results.push(await reads[index](query));
     return results;
   }
   async function rejectionsFrom(reads) {
     return Promise.all(entries.map(async ([, query], index) => {
       try { await reads[index](query); return "allowed"; } catch (error) { return error.message; }
     }));
   }
   const vaultReaders = readers(sdk);
   sdk.context.manifest.endpoints = endpoints;
   const vaultForged = await rejectionsFrom(vaultReaders);
   hostManifest.endpoints = endpoints;
   await rerenderProvider({ ...hostContext });
   const vaultData = await readAll(vaultReaders);
   const chainReaders = readers(sdk.forChain(56));
   const chainData = await readAll(chainReaders);
   delete hostManifest.endpoints;
   await rerenderProvider({ ...hostContext });
   const vaultRevoked = await rejectionsFrom(vaultReaders);
   const chainRevoked = await rejectionsFrom(chainReaders);

   await renderMiniApp();
   const appReaders = readers(miniAppSdk);
   miniAppSdk.context.manifest.endpoints = endpoints;
   const appForged = await rejectionsFrom(appReaders);
   await renderMiniApp(endpoints);
   const appData = await readAll(appReaders);
   await renderMiniApp();
   const appRevoked = await rejectionsFrom(appReaders);
   return { vaultForged, vaultData, chainData, vaultRevoked, chainRevoked, appForged, appData, appRevoked,
     stable: entries.every(([name], index) => vaultReaders[index] === sdk[name] && appReaders[index] === miniAppSdk[name]) };
 }, { queries: binanceQueries, endpoints: Object.keys(binanceEndpoints) });
 for (const rejection of [...binance.vaultForged, ...binance.vaultRevoked, ...binance.chainRevoked, ...binance.appForged, ...binance.appRevoked]) {
   assert.match(rejection, /manifest\.endpoints/);
 }
 const expectedData = Object.values(binanceFixtures);
 for (const result of [binance.vaultData, binance.chainData, binance.appData]) assert.deepEqual(result, expectedData);
 assert.equal(binance.stable, true);
 const expectedRequests = Object.entries(binanceQueries).map(([name, query]) => ({
   name, method: "GET", query: Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])),
 }));
 assert.deepEqual(binanceRequests, [...expectedRequests, ...expectedRequests, ...expectedRequests]);
 // Retained read callbacks must use the latest authorization context and RPC client.
 const readStability=await page.evaluate(async()=>{
  const first=sdk.readContract;globalThis.savedRead=first;
  const original=await readOwner(first);
  const handle=await sdk.resolveContract('position',[1n]);
  const request={contract:handle,abi:[{type:'function',name:'owner',stateMutability:'view',inputs:[],outputs:[{type:'address'}]}],functionName:'owner'};
  await first(request);
  await rerenderProvider({...hostContext,host:{...hostContext.host,marketPhase:'dex-listed',taxInfo:{quoteToken:'0x'+(6).toString(16).padStart(40,'0')}}});
  let revoked;try{await first(request);revoked='allowed';}catch(e){revoked=e.message;}
  let currentHandle;try{currentHandle=await first({...request,contract:await sdk.resolveContract('position',[1n])});}catch(e){currentHandle=e.message;}
  return {stable:first===sdk.readContract,original,current:await readOwner(first),revoked,currentHandle};
 });
 assert.equal(readStability.stable,true,'Host context updates must preserve sdk.readContract identity');
 assert.equal(readStability.original,readStability.current);
 assert.equal(readStability.currentHandle,readStability.current);
 assert.match(readStability.revoked,/forged-or-expired-handle/,'Retained callbacks must not accept handles from an obsolete authorization context');
 const clientStability=await page.evaluate(async()=>{
  const originalClient=env.client;const owner='0x'+(7).toString(16).padStart(40,'0');
  env.client={...originalClient,readContract:async()=>owner,call:async()=>({data:encodeOwner(owner)})};
  await rerenderProvider();
  const result={stable:savedRead===sdk.readContract,owner,read:await readOwner(savedRead),call:await readOwner(savedRead,undefined,{gasPrice:1n})};
  env.client=undefined;await rerenderProvider();
  try{await readOwner(savedRead);result.unavailable='allowed';}catch(e){result.unavailable=e.message;}
  result.stableWhileUnavailable=savedRead===sdk.readContract;
  env.client=originalClient;await rerenderProvider();return result;
 });
 assert.equal(clientStability.stable,true);assert.equal(clientStability.stableWhileUnavailable,true);
 assert.equal(clientStability.read,clientStability.owner);assert.equal(clientStability.call,clientStability.owner);
 assert.match(clientStability.unavailable,/client-unavailable/);
 // A host update during validation must not mix authorization from one client with another RPC.
 const inFlight=await page.evaluate(async()=>{
  const originalClient=env.client;const context=hostContext;
  let entered,release;const started=new Promise(r=>{entered=r;});
  const previousOwner='0x'+(10).toString(16).padStart(40,'0');const nextOwner='0x'+(11).toString(16).padStart(40,'0');
  env.client={...originalClient,getBlockNumber:()=>{entered();return new Promise(r=>{release=r;});},readContract:async()=>previousOwner};
  await rerenderProvider();const pending=readOwner(savedRead);await started;
  env.client={...originalClient,readContract:async()=>nextOwner};await rerenderProvider();release(100n);
  const result={previous:await pending,current:await readOwner(savedRead),previousOwner,nextOwner};
  await rerenderProvider({...context,chainId:97});
  try{await readOwner(savedRead);result.wrongChain='allowed';}catch(e){result.wrongChain=e.message;}
  env.client=originalClient;await rerenderProvider(context);return result;
 });
 assert.equal(inFlight.previous,inFlight.previousOwner);assert.equal(inFlight.current,inFlight.nextOwner);
 assert.match(inFlight.wrongChain,/chain-changed/);
 const pending=await page.evaluate(async()=>{const p={policyId:'none',tokenId:1n,amount:1n};return Promise.allSettled([sdk.withdrawNftAccount(p),sdk.withdrawNftAccount(p)]).then(r=>r.map(x=>x.reason?.message));});assert.match(pending[0],/policy-not-approved/);assert.match(pending[1],/withdrawal-pending/);
 const execution=await page.evaluate(async()=>{
  const abi=[{type:'function',name:'execute',stateMutability:'payable',inputs:[{type:'address'},{type:'uint256'},{type:'bytes'},{type:'uint8'}],outputs:[{type:'bytes'}]}];
  const handle=await sdk.resolveContract('position',[1n]);
  const request={contract:handle,abi,functionName:'execute',args:[hostContext.tokenAddress,0n,'0x12345678',0]};
  const prepared=await sdk.simulateContract(request);
  const simulated=await sdk.writeContract(prepared.request);
  const direct=await sdk.writeContract(request);
  const failures={};
  const denied=async(key,call)=>{try{await call();failures[key]='allowed';}catch(e){failures[key]=e.message;}};
  // A component cannot expand the host manifest's reviewed allow list.
  sdk.context.manifest.match.bindings[0].resolvedContracts[0].allow.push('function execute(address,uint256,bytes)');
  for(const method of ['simulateContract','writeContract']){
   await denied(method+'Raw',()=>sdk[method]({...request,contract:undefined,address:hostContext.vaultAddress}));
   await denied(method+'Forged',()=>sdk[method]({...request,contract:{...handle}}));
   await denied(method+'Overload',()=>sdk[method]({...request,abi:[{...abi[0],inputs:abi[0].inputs.slice(0,3)}],args:request.args.slice(0,3)}));
   await denied(method+'Value',()=>sdk[method]({...request,value:1n}));
  }
  return {simulated,direct,failures,sends:env.state.sends};
 });
 assert.match(execution.simulated,/^0x/);assert.match(execution.direct,/^0x/);assert.equal(execution.sends,2);
 for(const method of ['simulateContract','writeContract']){
  assert.match(execution.failures[method+'Raw'],/use-restricted-entry/);
  assert.match(execution.failures[method+'Forged'],/forged-or-expired-handle/);
  assert.match(execution.failures[method+'Overload'],/selector-not-allowed/);
  assert.match(execution.failures[method+'Value'],/value-not-allowed/);
 }
 // Bound Vaults use the existing target policy for their NFT sell-back flow.
 const vaultApproval = await page.evaluate(async () => {
   const nft = "0x" + "3".repeat(40);
   const unlisted = "0x" + "7".repeat(40);
   const vault = hostContext.vaultAddress;
   const binding = hostManifest.match.bindings[0];
   const originalWallet = env.walletClient;
   const sent = [];
   binding.externalContracts = [{ address: nft, label: "Vault NFT" }];
   env.walletClient = { ...originalWallet, writeContract: async ({ address, functionName, args }) => {
     sent.push([address, functionName, ...args]);
     return "0x" + "4".repeat(64);
   } };
   try {
     await rerenderProvider();
     const request = {
       contract: "nft", address: nft, functionName: "setApprovalForAll", args: [vault, true],
       abi: [{ type: "function", name: "setApprovalForAll", stateMutability: "nonpayable",
         inputs: [{ type: "address" }, { type: "bool" }], outputs: [] }],
     };
     const errors = [];
     for (const bound of [sdk, sdk.forChain(56)]) {
       await bound.simulateContract(request);
       await bound.writeContract(request);
       for (const method of ["simulateContract", "writeContract"]) {
         try { await bound[method]({ ...request, address: unlisted }); }
         catch (error) { errors.push(error.message); }
       }
     }
     return { nft, vault, sent, errors };
   } finally {
     delete binding.externalContracts;
     env.walletClient = originalWallet;
     await rerenderProvider();
   }
 });
 assert.deepEqual(vaultApproval.sent, Array(2).fill([vaultApproval.nft, "setApprovalForAll", vaultApproval.vault, true]));
 assert.deepEqual(vaultApproval.errors, Array(4).fill("resolved-contract/unapproved-raw-target"));
 assert.match(await page.evaluate(()=>testWrite()),/^0x/);assert.equal(await page.evaluate(()=>env.state.sends),3);
 const denied=await page.evaluate(async()=>{env.state.changeOnSimulation=true;try{await testWrite();return 'sent';}catch(e){return e.message;}});assert.match(denied,/wallet-or-chain-changed|ownership-check-failed/);assert.equal(await page.evaluate(()=>env.state.sends),3);
 const isolated=await page.evaluate(()=>{sdk.context.host.taxInfo.quoteToken='0x'+(88).toString(16).padStart(40,'0');return hostContext.host.taxInfo.quoteToken!==sdk.context.host.taxInfo.quoteToken;});assert(isolated,'Component context must not mutate host authorization inputs');
 for(const chainId of [97,56]){
 const vaultAssembly=await page.evaluate(chain=>testVaultAssembly(chain),chainId);
 const expectedSends=[
  {target:vaultAssembly.runtimeA,functionName:'commitTapeout',value:'0'},
  {target:vaultAssembly.runtimeA,functionName:'revealTapeout',value:'2000000000000000'},
 ];
  expectedSends.push({target:vaultAssembly.runtimeA,functionName:'verifyMiner',value:'0'});
  expectedSends.push({target:vaultAssembly.tokenA,functionName:'approve',value:'0'});
  for(const functionName of ['createFarm','upgradeFarm','joinFarm','openFarmStake','openFarmStakeAmount','buyFuel','claimMiner','claimMany','claimStakePrincipal','claimStakeReward','claimFarmProduction','claimRewards','exitFarm']){
   expectedSends.push({target:vaultAssembly.runtimeA,functionName,value:'0'});
  }
  expectedSends.push({target:vaultAssembly.runtimeA,functionName:'claimMiner',value:'0'});
  assert.deepEqual(vaultAssembly.verifyReceipt,{result:true,status:'success'});
  assert.equal(new Set(vaultAssembly.sends.map(({functionName})=>functionName)).size,17);
  for(const method of ['claimMiner','claimStakePrincipal','claimStakeReward','claimFarmProduction']){
   assert.deepEqual(vaultAssembly.claimReceipts[method],{result:3n,status:'success',receivedTokenWei:3n});
  }
  assert.equal(vaultAssembly.claimReceipts.claimMany.result.token,vaultAssembly.tokenA);
  assert.equal(vaultAssembly.claimReceipts.claimMany.result.account,vaultAssembly.user);
  assert.deepEqual(vaultAssembly.claimReceipts.claimMany.result.minerIds,[1n]);
  assert.deepEqual(vaultAssembly.claimReceipts.claimMany.result.amounts,[3n]);
  assert.equal(vaultAssembly.claimReceipts.claimMany.receivedTokenWei,3n);
  assert.equal(vaultAssembly.claimReceipts.claimMany.status,'success');
  assert.equal(vaultAssembly.claimReceipts.claimRewards.result.token,vaultAssembly.tokenA);
  assert.equal(vaultAssembly.claimReceipts.claimRewards.result.account,vaultAssembly.user);
  for(const group of ['miners','stakes','farms'])assert.deepEqual(vaultAssembly.claimReceipts.claimRewards.result[group],{ids:[1n],amounts:[3n],total:3n});
  assert.equal(vaultAssembly.claimReceipts.claimRewards.receivedTokenWei,9n);
  assert.equal(vaultAssembly.claimReceipts.claimRewards.status,'success');
  assert.deepEqual(vaultAssembly.claimReceipts.reverted,{result:3n,status:'reverted',receivedTokenWei:0n});
  assert.equal(vaultAssembly.tokenBalance,24n);
  assert.equal(vaultAssembly.receiptRequests.length,expectedSends.length);
  assert(vaultAssembly.receiptRequests.every((request)=>request.chainId===chainId));
  assert.match(vaultAssembly.failures.tokenSpendingUnapproved,/token-spending-not-approved/);
  assert.match(vaultAssembly.failures.approvalOtherSpender,/spender/);
  assert.match(vaultAssembly.failures.approvalTokenOverride,/handle-with-address/);
  assert.match(vaultAssembly.failures.approvalRaw,/assembly-handle-required/);
  assert.match(vaultAssembly.failures.approvalOverCap,/approval|allowance/);
  assert.match(vaultAssembly.failures.approvalValue,/value-mismatch/);
  assert.match(vaultAssembly.failures.approvalTokenMismatch,/runtime-token-mismatch/);
  assert.match(vaultAssembly.failures.claimTokenMismatch,/runtime-token-mismatch/);
  assert.match(vaultAssembly.failures.approvalFalseSimulation,/approval.*simulation/);
  assert.match(vaultAssembly.failures.approvalFalse,/approval.*simulation/);
  assert.match(vaultAssembly.failures.approvalTokenCodeChanged,/code-hash-mismatch/);
  assert.match(vaultAssembly.failures.existingAllowanceOverCap,/allowance/);
  assert.match(vaultAssembly.failures.upgradeAllowanceOverCap,/allowance/);
  assert.match(vaultAssembly.failures.farmBurnCostOverCap,/cap/);
  assert.match(vaultAssembly.failures.nonzeroFarmValue,/value-mismatch/);
  assert.match(vaultAssembly.failures.otherProjectFarmOverride,/handle-with-address/);
  assert.match(vaultAssembly.failures.stakeAmountOverCap,/cap/);
  assert.match(vaultAssembly.failures.fuelCostOverCap,/cap/);
  assert.match(vaultAssembly.failures.claimForOther,/account|recipient/);
  assert.match(vaultAssembly.failures.verifyValue,/value-mismatch/);
  assert.match(vaultAssembly.failures.otherRuntimeOverride,/handle-with-address/);
  assert.match(vaultAssembly.failures.otherRuntimeRaw,/assembly-handle-required/);
  assert.match(vaultAssembly.failures.verifyOnSwappedRuntime,/runtime-vault-mismatch/);
  assert.match(vaultAssembly.failures.walletChangedAfterSimulation,/wallet-or-chain-changed/);
  assert.match(vaultAssembly.failures.chainChangedAfterSimulation,/wallet-or-chain-changed/);
 assert.deepEqual(vaultAssembly.sends,expectedSends);
 assert.equal(vaultAssembly.commitReceipt.status,'success');
 assert.equal(vaultAssembly.revealReceipt.status,'success');
 assert.match(vaultAssembly.failures.wrongProject,/invalid-assembly-request/);
 assert.match(vaultAssembly.failures.mutatedAbi,/selector-not-allowed/);
 assert.match(vaultAssembly.failures.otherRuntime,/runtime-vault-mismatch/);
 assert.match(vaultAssembly.failures.wrongValue,/value-mismatch/);
 assert.match(vaultAssembly.failures.wrongLength,/netlist-length/);
 assert.match(vaultAssembly.failures.rawTarget,/assembly-handle-required/);
 assert.match(vaultAssembly.failures.forgedHandle,/forged-or-expired-handle/);
 assert.match(vaultAssembly.failures.implementationCodeChanged,/implementation-hash-mismatch/);
 assert.match(vaultAssembly.failures.upgradedAfterSimulation,/implementation-address-mismatch/);
 assert.match(vaultAssembly.failures.missingApproval,/artifact-not-approved/);
 assert.match(vaultAssembly.failures.manifestDigestMismatch,/artifact-not-approved/);
 assert.match(vaultAssembly.failures.componentDigestMismatch,/artifact-not-approved/);
 assert.match(vaultAssembly.failures.otherChainApproval,/approval-chain-mismatch/);
 assert.deepEqual(vaultAssembly.sharedResolution,{concurrentResolverReads:1,completedResolverReads:1,distinctHandles:true});
 assert.ok(vaultAssembly.resolverReads.length>0);
 for(const read of vaultAssembly.resolverReads)assert.deepEqual(read,{address:vaultAssembly.vaultA,args:[]});
 const legacy=await page.evaluate(chain=>testVaultAssembly(chain,false),chainId);
 assert.deepEqual(legacy.sends,[
  {target:legacy.runtimeA,functionName:'commitTapeout',value:'0'},
  {target:legacy.runtimeA,functionName:'revealTapeout',value:'2000000000000000'},
 ]);
 assert.match(legacy.failures.undeclaredVerify,/selector-not-allowed/);
 assert.equal(legacy.commitReceipt.status,'success');
 assert.equal(legacy.revealReceipt.status,'success');
 assert.equal(legacy.tokenBalance,0n);
 const upgraded=await page.evaluate(chain=>testVaultAssembly(chain,true,true),chainId);
 const v13Methods=['claimBurnPowerReward','checkpoint','checkpointFarmStats','clearExpiredTapeout','openFarmStakeWithProof','burnForFarmPower'];
 const v13ExtraSends=v13Methods.map(functionName=>({target:upgraded.runtimeA,functionName,value:'0'}));
 assert.deepEqual(upgraded.sends,[...expectedSends.slice(0,-1),...v13ExtraSends,expectedSends.at(-1)]);
 assert.equal(upgraded.receiptRequests.length,upgraded.sends.length);
 for(const functionName of v13Methods)assert.equal(upgraded.claimReceipts[functionName].status,'success');
 for(const functionName of ['checkpoint','checkpointFarmStats']){
  assert.deepEqual(upgraded.claimReceipts[functionName].result,[false,100n]);
 }
 for(const functionName of ['claimMany','claimRewards']){
  const oldReceipt=vaultAssembly.claimReceipts[functionName];
  assert.equal(Object.hasOwn(oldReceipt.result,'minerBurnAmounts'),false);
  const receipt=upgraded.claimReceipts[functionName];
  const count=functionName==='claimMany'?1:20;
  assert.equal(receipt.status,'success');
  assert.deepEqual(receipt.result.minerBurnAmounts,Array(count).fill(2n));
  assert.deepEqual(receipt.result.minerPayoutWads,Array(count).fill(5n));
  assert.equal(receipt.result.totalMinerBurn,BigInt(count)*2n);
 }
 assert.equal(upgraded.claimReceipts.claimRewards.result.positiveCount,22n);
 assert.equal(upgraded.claimReceipts.claimRewards.receivedTokenWei,66n);
 assert.match(upgraded.failures.legacyJoin,/selector-not-allowed/);
 assert.match(upgraded.failures.claimForOther,/account/);
 assert.notEqual(upgraded.failures.joinCodeTooShort,'allowed');
 const expectedV13Failures={
  checkpointZero:/invalid-checkpoint-steps/,
  checkpointOverCap:/invalid-checkpoint-steps/,
  farmCheckpointOverCap:/invalid-checkpoint-steps/,
  clearWithValue:/value-mismatch/,
  stakeOverCap:/spend-cap-exceeded/,
  burnOverCap:/spend-cap-exceeded/,
  stakeInsufficientAllowance:/insufficient-allowance/,
  burnWithoutMinPower:/invalid-min-power/,
  minerBatchTooLarge:/claim-batch-limit/,
  stakeBatchTooLarge:/claim-batch-limit/,
  farmBatchTooLarge:/claim-batch-limit/,
 };
 for(const [name,expected] of Object.entries(expectedV13Failures))assert.match(upgraded.failures[name],expected,name);
 const decodedCheckpointError={errorName:'CheckpointRequired',args:[42n]};
 assert.deepEqual(upgraded.checkpointReverts,{
  simulateContract:decodedCheckpointError,
  writeContract:decodedCheckpointError,
 });
 }
 // Intercept the host's real browser request outside the App realm.
 const reviewRequests = [];
 const previewRequests = [];
 const approvalUrl = "https://workbench.utter.cash/api/runtime/approval";
 const reviewTarget = route => {
   const target = Object.fromEntries(new URL(route.request().url()).searchParams);
   for (const key of ["protocolVersion", "chainId", "registryChainId"]) target[key] = Number(target[key]);
   return target;
 };
 await page.context().route(approvalUrl + "/preview?*", async route => {
   const target = reviewTarget(route);
   previewRequests.push({ method: route.request().method(), origin: route.request().headers().origin, target: { ...target } });
   // A production response for the same package must not authorize preview writes.
   if (previewRequests.length === 1) delete target.previewOrigin;
   await route.fulfill({
     headers: { "access-control-allow-origin": previewOrigin },
     json: { status: "approved", target, revision: 1 },
   });
 });
 await page.context().route(approvalUrl + "?*", async route => {
   const target = reviewTarget(route);
   const revision = reviewRequests.push({ ...target });
   if (revision === 2) target.previewOrigin = previewOrigin;
   await page.evaluate(() => globalThis.waitForDecision?.());
   await route.fulfill({
     headers: { "access-control-allow-origin": "*" },
     json: { status: revision === 1 ? "revoked" : "approved", target, revision },
   });
 });
 const prompts = [];
 page.on("dialog", dialog => { prompts.push(dialog.message()); return dialog.accept(); });
 const approval = await page.evaluate(async () => {
   const token = "0x" + "a".repeat(40);
   const operator = "0x" + "b".repeat(40);
   const contractId = "nft-market";
   const manifest = {
     artifactId: "vaultui_nft-market_" + "0".repeat(26), slug: "nft-market", schemaVersion: 2,
     mode: "mini-app", appModel: "standalone", match: { bindings: [] }, walletChains: [56],
     walletContracts: [{ id: contractId, chainId: 56, address: operator, allow: ["function buy()"], erc1155Approval: { allowlist: [token] } }],
   };
   const pins = {
     slug: manifest.slug, artifactId: manifest.artifactId, registryChainId: 56, version: "v1",
     releaseManifestHash: "0x" + "1".repeat(64), assetHashes: { manifestSha256: "2".repeat(64), componentSha256: "3".repeat(64) },
   };
   const releaseContext = { preview: false, ...pins };
   const owner = "0x" + "9".repeat(40);
   const session = { address: owner, isConnected: true };
   const sent = [];
   const failures = {};
   env.state.user = owner;
   env.state.chain = 56;
   env.connector = { uid: "connected" };
   let bridgeWrites = 0;
   let bridgeTest = false;
   env.walletClient = {
     account: { address: owner }, chain: { id: 56 },
     writeContract: async ({ address, args }) => {
       if (bridgeTest) bridgeWrites++;
       else sent.push([address, ...args]);
       return "0x" + "4".repeat(64);
     },
     sendTransaction: async () => { bridgeWrites++; return "0x" + "4".repeat(64); },
   };
   const legacy = walletRuntime;
   const failure = async fn => {
     try { await fn(); return "sent"; } catch (error) { return error.message; }
   };
   // Prepare in the trusted host phase. Observe changes *during* acquisition.
   env.status = "reconnecting";
   failures.reconnecting = await failure(prepareWallet);
   delete env.status;
   env.waitForWallet = async () => {
     for (const chainId of [97, 56]) { env.state.chain = chainId; env.accountChanged(); }
   };
   failures.walletAcquisition = await failure(prepareWallet);
   env.waitForWallet = async () => { env.connector = { uid: "other" }; };
   failures.connector = await failure(prepareWallet);
   delete env.waitForWallet;
   env.walletSession = null;
   await rerenderProvider();
   const unbound = walletRuntime;
   env.walletSession = await prepareWallet();
   await rerenderProvider();
   const acquiredBeforeApp = env.acquisitions;
   const runtime = { ...walletRuntime, getCode: async () => "0x60", readContract: async () => false, simulateContract: async () => {} };
   const render = (props = {}) => renderMiniApp(undefined, { manifest, releaseContext, runtime, session, ...props });
   const request = () => miniAppSdk.forChain(56).setNftApprovalForAll({ contractId, token, approved: true })
     .then(() => "sent", error => error.message);
   // Simulate an App replacing globals before its first render.
   let ambientCalls = 0;
   window.confirm = () => { ambientCalls++; return false; };
   window.fetch = async () => { ambientCalls++; throw new Error("Unexpected ambient fetch"); };
   const reviewed = (overrides = {}) => ({
     preview: true, reviewedNftApproval: { ...pins, origin: location.origin, tester: owner, ...overrides },
   });
   // Even the declared buy() call stays blocked with a preview session.
   const otherWrite = () => miniAppSdk.forChain(56).sendTransaction({ to: operator, data: "0xa6f2ae3a" });
   for (const [key, props] of Object.entries({
     preview: { releaseContext: { preview: true } }, legacy: { releaseContext: undefined },
     otherTester: { releaseContext: reviewed({ tester: operator }) },
     otherOrigin: { releaseContext: reviewed({ origin: "https://other.example.test" }) },
     otherSession: { releaseContext: reviewed(), session: { ...session, address: operator } },
     otherWallet: { session: { ...session, address: operator } },
     noWatcher: { runtime: { ...runtime, watchAccount: undefined } },
     noSession: { runtime: { ...runtime, assertWalletSession: undefined } },
     legacyWriter: { runtime: legacy }, unbound: { runtime: unbound },
   })) {
     await render(props);
     miniAppSdk.context.releaseContext = releaseContext;
     miniAppSdk.forChain(56).context.manifest.releaseContext = releaseContext;
     failures[key] = await request();
     if (key === "otherSession") failures.ineligibleSend = await failure(otherWrite);
   }
   await render({ releaseContext: reviewed() });
   failures.previewSend = await failure(otherWrite);
   failures.productionDecision = await request();
   const previewSuccess = await request();
   await render();
   const hidden = !("releaseContext" in miniAppSdk.context) && !("releaseContext" in miniAppSdk.forChain(56).context);
   const decode = TextDecoder.prototype.decode;
   const read = ReadableStreamDefaultReader.prototype.read;
   const getPrototypeOf = Object.getPrototypeOf;
   const size = Object.getOwnPropertyDescriptor(getPrototypeOf(Uint8Array.prototype), "byteLength").get;
   const messageData = Object.getOwnPropertyDescriptor(MessageEvent.prototype, "data");
   const reviewing = Promise.withResolvers();
   const releaseReview = Promise.withResolvers();
   globalThis.waitForDecision = () => { reviewing.resolve(); return releaseReview.promise; };
   let chunks = 0;
   let buffers = 0;
   let decisions = 0;
   try {
     Object.getPrototypeOf = value => {
       if (value?.status === "revoked" && value.target?.permission === "erc1155Approval") {
         ambientCalls++;
         throw new Error("Unexpected App access to the review");
       }
       return getPrototypeOf(value);
     };
     TextDecoder.prototype.decode = ReadableStreamDefaultReader.prototype.read = () => {
       ambientCalls++;
       throw new Error("Unexpected App decoder or reader");
     };
     const revoked = request();
     await Promise.race([reviewing.promise, revoked.then(message => { throw new Error("Review did not start: " + message); })]);
     // Install these only after fetch starts. A page-side reader would expose
     // its chunk to native promise resolution before any post-await checks.
     Object.defineProperty(Object.prototype, "then", {
       configurable: true, get() {
         if (Object.hasOwn(this, "done") && this.value instanceof Uint8Array) {
           chunks++;
           delete Object.prototype.then;
         }
       },
     });
     Object.defineProperty(Uint8Array.prototype, "byteLength", {
       configurable: true, get() { buffers++; return Reflect.apply(size, this, []); },
     });
     Object.defineProperty(MessageEvent.prototype, "data", {
       configurable: true, get() {
         const value = Reflect.apply(messageData.get, this, []);
         if (typeof value === "boolean") { decisions++; return true; }
         return value;
       },
     });
     releaseReview.resolve();
     failures.revoked = await revoked;
   } finally {
     delete globalThis.waitForDecision;
     delete Object.prototype.then;
     delete Uint8Array.prototype.byteLength;
     Object.defineProperty(MessageEvent.prototype, "data", messageData);
     Object.getPrototypeOf = getPrototypeOf;
     TextDecoder.prototype.decode = decode;
     ReadableStreamDefaultReader.prototype.read = read;
   }
   // A preview decision cannot substitute for the bound release's decision either.
   failures.previewDecision = await request();
   // Change both hooks while the real fetch is in flight. Even a positive
   // response must fail closed, and restoring the hooks must allow a retry.
   const enteredReview = Promise.withResolvers();
   const continueReview = Promise.withResolvers();
   globalThis.waitForDecision = () => { enteredReview.resolve(); return continueReview.promise; };
   const inFlight = request();
   await Promise.race([enteredReview.promise, inFlight.then(message => { throw new Error("Review did not start: " + message); })]);
   const { constructor, then } = Promise.prototype;
   try {
     Promise.prototype.constructor = function OtherPromise() {};
     Promise.prototype.then = function (...args) { return Reflect.apply(then, this, args); };
     continueReview.resolve();
     failures.promiseHooks = await inFlight;
   } finally {
     Promise.prototype.constructor = constructor;
     Promise.prototype.then = then;
     delete globalThis.waitForDecision;
   }
   const success = await request();
   // Observe native Promise resolution throughout the actual bridge calls.
   // The client and writers must never appear there, even with transient hooks.
   let writerLookups = 0;
   let clientLookups = 0;
   const build = () => ({ account: owner, address: token, functionName: "setApprovalForAll", args: [operator, true], value: 0n });
   try {
     bridgeTest = true;
     Object.defineProperty(Function.prototype, "then", {
       configurable: true, get() { writerLookups++; return undefined; },
     });
     Object.defineProperty(Object.prototype, "then", {
       configurable: true, get() {
         if (this === env.walletClient || this === env.connector) {
           clientLookups++;
           delete Object.prototype.then;
         }
       },
     });
     await runtime.writeNftApproval(56, owner, build);
     await runtime.writeContract(56, build());
     await runtime.sendTransaction(56, { account: owner, to: token, data: "0x" });
   } finally {
     delete Function.prototype.then;
     delete Object.prototype.then;
     bridgeTest = false;
   }
   for (const key of ["manifest", "release", "chain", "account", "duplicate", "unmount"]) {
     const entered = Promise.withResolvers();
     const gate = Promise.withResolvers();
     globalThis.waitForDecision = () => { entered.resolve(); return gate.promise; };
     const pending = request();
     await Promise.race([entered.promise, pending.then(message => { throw new Error("Review request did not start: " + message); })]);
     if (key === "manifest") await render({ manifest: { ...manifest, slug: "other-app" } });
     if (key === "release") await render({ releaseContext: { ...releaseContext, version: "v2" } });
     if (key === "chain") { env.state.chain = 97; await render(); env.state.chain = 56; }
     if (key === "account") { env.state.user = operator; await render({ session: { ...session, address: operator } }); env.state.user = owner; }
     if (key === "unmount") unmountMiniApp();
     else await render();
     if (key === "duplicate") failures.duplicate = await request();
     gate.resolve();
     failures[key === "duplicate" ? "first" : key] = await pending;
   }
   // A session must stay invalid even if the same account reconnects.
   env.accountChanged();
   failures.walletEvent = await failure(() => runtime.writeNftApproval(56, owner, build));
   failures.expiredWrite = await failure(() => runtime.writeContract(56, build()));
   failures.expiredSend = await failure(() => runtime.sendTransaction(56, { account: owner, to: token, data: "0x" }));
   env.walletSession.dispose();
   env.walletSession.dispose();
   return { hidden, failures, success, previewSuccess, sent, token, operator, ambientCalls, chunks, buffers, decisions, writerLookups,
     bridgeWrites, clientLookups, lateAcquisitions: env.acquisitions - acquiredBeforeApp, watchers: env.watchers.size };

 });
 assert(approval.hidden);
 assert.equal(approval.ambientCalls, 0);
 assert.equal(approval.chunks, 0);
 assert.equal(approval.buffers, 0);
 assert.equal(approval.decisions, 0);
 assert.equal(approval.writerLookups, 0);
 assert.equal(approval.clientLookups, 0);
 assert.equal(approval.lateAcquisitions, 0);
 assert.equal(approval.watchers, 0);
 assert.equal(approval.bridgeWrites, 3);
 assert.equal(reviewRequests.length, 10);
 assert.equal(previewRequests.length, 2);
 assert.equal(prompts.filter(text => /preview.*BSC mainnet/i.test(text)).length, 2);
 for (const { method, origin, target } of previewRequests) {
   assert.equal(method, "GET");
   assert.equal(origin, previewOrigin);
   assert.deepEqual(target, { ...reviewRequests[0], previewOrigin });
   assert(!JSON.stringify(target).includes("0x" + "9".repeat(40)), "Keep the tester address out of the review URL");
 }
 assert.match(approval.failures.productionDecision, /not-approved/);
 assert.match(approval.failures.previewDecision, /not-approved/);
 assert.match(approval.failures.previewSend, /Preview fixtures/);
 assert.match(approval.failures.ineligibleSend, /Preview fixtures/);
 assert.equal(approval.previewSuccess, "sent");
 assert.match(approval.failures.promiseHooks, /decision-unavailable/);
 assert.match(approval.failures.noWatcher, /account-observation-unavailable/);
 assert.match(approval.failures.noSession, /session-unavailable/);
 assert.match(approval.failures.legacyWriter, /writer-unavailable/);
 assert.match(approval.failures.walletAcquisition, /session-changed/);
 assert.match(approval.failures.connector, /session-changed/);
 assert.match(approval.failures.reconnecting, /session-unavailable/);
 for (const key of ["walletEvent", "expiredWrite", "expiredSend"]) assert.match(approval.failures[key], /session-unavailable/);
 assert.match(approval.failures.revoked, /not-approved/);
 assert.equal(approval.success, "sent");
 assert.equal(approval.failures.first, "sent");
 for (const [name, message] of Object.entries(approval.failures)) {
   if (name !== "first") assert.notEqual(message, "sent", name);
 }
 assert.deepEqual(approval.sent, Array(3).fill([approval.token, approval.operator, true]));
 assert.deepEqual(errors,[]);console.log('Provider browser checks passed ('+(packaged?'package':'source')+'), including ERC-1155 approval lifetimes, legacy and TAPEX v1.3 assembly methods, mocked claim payouts and reverted receipts, bounded token spending, and project isolation on BNB chains 56 and 97.');
} finally {await browser?.close();await rm(tmp,{recursive:true,force:true});}

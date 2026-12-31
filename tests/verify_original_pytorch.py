"""Optional same-environment verification; run locally with original frozen assets.
Example: python tests/verify_original_pytorch.py --source /path/to/data_analysis/Step_04 --assets /path/to/Step_05_web
The --assets folder must contain Step_04/ and Step_05/ as supplied in the deployment asset ZIP.
"""
import argparse, json, importlib.util, pathlib, sys
import numpy as np
import torch
import joblib
P=pathlib.Path
a=argparse.ArgumentParser()
a.add_argument('--source',required=True,type=P)
a.add_argument('--assets',required=True,type=P)
args=a.parse_args()
source=args.source.resolve();base=args.assets.resolve()
sys.path.insert(0,str(source))
spec=importlib.util.spec_from_file_location('frozen_v3',source/'04_train_oof_warning_model_V3.py')
v3=importlib.util.module_from_spec(spec);sys.modules[spec.name]=v3;spec.loader.exec_module(v3)
S05=base/'Step_05/locked_internal_validation';pre=base/'Step_04/checkpoints/sahg_encoder_pretrained.pt'
root=P(__file__).resolve().parent.parent
meta=json.loads((root/'model/runtime_meta.json').read_text());fixture=json.loads((root/'model/selftest.json').read_text())
freeze=json.loads((S05/'FROZEN_MODEL_SPECIFICATION_BEFORE_VALIDATION.json').read_text())
models=[]
for i in range(2):
    model,_,_=v3.make_model_from_pretrain(pre,torch.device('cpu'),len(meta['input_features']),freeze['head_dropout'])
    model.load_state_dict(torch.load(S05/'models'/f'final_sahg_member_{i}.pt',map_location='cpu',weights_only=False)['model_state_dict'],strict=True)
    model.eval();models.append(model)
gbm=joblib.load(S05/'models/final_past_only_gbm.joblib')
for c in fixture['cases']:
    e=c['expected'];s=e['selected'];tab=np.asarray([e['tabular']],np.float32);N=len(s)
    batch={'vars':torch.tensor([[x['i'] for x in s]],dtype=torch.int64),
           'values':torch.tensor([[x['value'] for x in s]],dtype=torch.float32),
           'lag_h':torch.tensor([[x['lag'] for x in s]],dtype=torch.float32),
           'delta_h':torch.tensor([[x['delta'] for x in s]],dtype=torch.float32),
           'mask':torch.ones((1,N),dtype=torch.bool),'lengths':torch.tensor([N],dtype=torch.int64),
           'tabular':torch.from_numpy(tab)}
    with torch.no_grad(): p=np.array([torch.sigmoid(m(batch))[0].item() for m in models])
    deep=float(p.mean());tree=float(gbm.predict_proba(tab)[0,1]);raw=v3.logit_blend(np.array([deep]),np.array([tree]),freeze['final_blend_weight_sahg']);risk=float(v3.apply_platt_calibrator(raw,freeze['final_platt_calibrator'],freeze['calibration_eps'])[0])
    de=float(np.abs(p-np.array(e['individual'])).max());te=abs(tree-e['tree']);re=abs(risk-e['risk'])
    print(c['name'], 'deep',de, 'gbm',te,'risk',re)
    assert de<=fixture['tolerances']['deep'] and te<=fixture['tolerances']['tree'] and re<=fixture['tolerances']['risk']
print('PASS — original PyTorch CPU forward and GBM on all prepared synthetic fixtures.')

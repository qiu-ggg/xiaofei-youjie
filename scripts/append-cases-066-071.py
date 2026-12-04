#!/usr/bin/env python3
"""Append 6 new official cases (CASE-066..071) to the 消费有解 library.
All facts rewritten in own words, fully anonymized, official sources only.
Every source was re-fetched and verified 2026-11-26 before writing.
Run once from ~/workspace/xiaofei-youjie/improved/improved-source.

After running:
  1. add CASE_PRIMARY entries in kb/scripts/build_chunks.py
  2. python kb/scripts/build_chunks.py
  3. python kb/scripts/build_library.py
  4. update hardcoded "65 个" strings in src/ to 71
  5. npm run build && node scripts/eval-rag.mjs && node scripts/eval-agent-hab.mjs
"""
import json, io

BASE = "kb/data"
TODAY = "2026-11-26"

NEW_CASES = [
    {
        "id": "CASE-066",
        "title": "新车三次动力受限修不好，消协调解退车并全额退还34万元",
        "source_type": "消协调解",
        "source_org": "东莞市消费者委员会",
        "source_url": "https://www.163.com/dy/article/KNSP9REF05129QAF.html",
        "published_at": "2026-03-10",
        "region": "广东省东莞市",
        "scenario_tags": ["auto", "product_defect"],
        "facts": "2025年8月，消费者陈先生在东莞某汽车销售公司购买一辆混合动力汽车，价款34万元。同年9月、10月，车辆三次出现动力受限问题，先后返厂维修三次，均未根治。陈先生认为车辆存在无法根治的安全隐患，要求退车退款；商家以“故障可以修”“不符合退车条件”为由拒绝。陈先生向东莞市消费者委员会求助。",
        "dispute_focus": "新车同一问题三次维修仍未根治，是否符合退车条件；未达到“同一质量问题累计修理超4次”的法定退车条件时，消费者能否因安全隐患要求退车退款",
        "outcome": "东莞市消委会核实购车合同、维修结算单等证据后，依据《家用汽车产品修理更换退货责任规定》释法明理，指出虽未达到“同一质量问题累计修理超4次”的法定退车条件，但多次检修未根治已影响消费者对车辆安全性的信任。经调解，商家同意退车，一次性全额退还34万元购车款。",
        "compensation_range": "退车并全额退还购车款340000元",
        "legal_bases": [
            {"law": "家用汽车产品修理更换退货责任规定", "article": "第二十四条"},
            {"law": "中华人民共和国民法典", "article": "第五百七十七条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第二十四条"},
        ],
        "consumer_tips": [
            "新车反复出现同一故障，每次维修都留存结算单",
            "动力受限等涉及安全的故障要重点记录",
            "未达到法定退车次数时，可主张车辆不符合质量要求、构成根本违约",
            "协商不成可向消协投诉或起诉",
        ],
        "evidence_list": ["购车合同与发票", "每次维修结算单", "故障复现照片/视频", "与商家沟通记录"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人以陈先生指代，汽车销售公司名称未公开",
        "is_synthetic": False,
        "quality_score": 5,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-067",
        "title": "无资质工作室做胶原填充效果差，消协联合卫健委调解退还23500元",
        "source_type": "消协调解",
        "source_org": "江都区消费者协会",
        "source_url": "https://news.qq.com/rain/a/20260312A03RFO00",
        "published_at": "2026-03-12",
        "region": "江苏省扬州市江都区",
        "scenario_tags": ["health_beauty", "safety"],
        "facts": "2025年1月，消费者沈女士在丁沟镇一家美容工作室做面部清洁护理时，被劝说做胶原蛋白填充手术，前后三、四次花费5万多元。术后效果不理想，商家称需要时间修复，但两个月后仍无改善。沈女士对该店资质、产品产生质疑，要求退款遭拒，遂向消协投诉。",
        "dispute_focus": "无《医疗机构执业许可证》的工作室开展胶原蛋白填充是否合法；术后效果不理想、商家拖延修复，消费者能否要求退款",
        "outcome": "江都区消协丁沟分会调查发现，该店无《医疗机构执业许可证》，且无法提供相关美容产品。消协联合卫健委现场调解，商家起初拒绝退款；经调解冷静后，商家主动与沈女士达成和解，退还23500元。",
        "compensation_range": "退还23500元",
        "legal_bases": [
            {"law": "医疗美容服务管理办法", "article": "第十一条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第十六条"},
            {"law": "中华人民共和国民法典", "article": "第五百七十七条"},
        ],
        "consumer_tips": [
            "做医美前核查机构《医疗机构执业许可证》和医生执业资格",
            "警惕免费体验后被劝说做高价项目",
            "签订详细书面合同，仔细阅读条款",
            "收集保管合同、票据、服务记录及前后对比照片视频",
        ],
        "evidence_list": ["缴费凭证", "诊疗记录", "机构资质核查结果", "术前术后对比照片", "与商家沟通记录"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人以沈女士指代，美容工作室名称未公开",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-068",
        "title": "保价白酒运输碎裂只肯按市价赔，消协调解按保价额赔3000元",
        "source_type": "消协调解",
        "source_org": "吉林省消费者协会",
        "source_url": "http://www.jl.chinanews.com.cn/xwfbh/2023-03-16/224548.html",
        "published_at": "2023-03-16",
        "region": "吉林省长春市",
        "scenario_tags": ["delivery_logistics", "format_contract"],
        "facts": "2022年9月7日，消费者孙先生通过某物流公司将一坛老窖白酒从丹东运输到长春，并为白酒选择了保价3000元的服务。收货后孙先生发现外包装损坏、酒坛碎裂，白酒损毁，向物流公司申请赔偿。物流公司认为孙先生提供的证据达不到保价额度，不同意按保价额赔偿，只愿按当时市场价格1200元赔付。孙先生不同意该赔偿方案，向吉林省消费者协会投诉。",
        "dispute_focus": "保价快件全部损毁后，物流公司能否以“保价金额与实际金额不同取较低者”的内部赔付规则，只按市场价1200元赔偿；该赔付规则是否属于不公平格式条款",
        "outcome": "吉林省消协调查后认为，按快递相关法律法规，保价快件全部损毁的应按保价额赔偿；物流公司与消费者签订的保价协议虽明确了赔付规则，但以较低金额赔付显失公平，应视为无效条款。经多次沟通调解，物流公司同意向消费者赔付保价额3000元。（评析中同时引用《邮政法》第四十七条“保价的给据邮件丢失或者全部损毁的，按照保价额赔偿”。）",
        "compensation_range": "按保价额赔偿3000元",
        "legal_bases": [
            {"law": "快递暂行条例", "article": "第二十七条"},
            {"law": "中华人民共和国民法典", "article": "第四百九十七条"},
        ],
        "consumer_tips": [
            "寄贵重物品尽量保价，并写明内件品名和价值",
            "办理保价时认真阅读服务条款，对不公平条款及时提出",
            "收货先验货再签收，发现破损当场拍照并联系快递公司",
            "协商不成可向消协或邮政管理部门投诉",
        ],
        "evidence_list": ["快递单号与面单", "保价凭证", "内件购买凭证", "破损照片", "与物流公司沟通记录"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人以孙先生指代，物流公司名称未公开",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-069",
        "title": "干衣机里有绒毛疑似用过，商家换新机并赔偿10000元",
        "source_type": "消协调解",
        "source_org": "吉林省消费者协会",
        "source_url": "http://www.jl.chinanews.com.cn/xwfbh/2023-03-16/224548.html",
        "published_at": "2023-03-16",
        "region": "吉林省长春市",
        "scenario_tags": ["appliance_digital", "product_defect"],
        "facts": "2021年6月18日，消费者刘先生在长春市某商场购买一台干衣机。商家送货时，刘先生发现机器里有绒毛，怀疑机器被使用过、不是全新机器，向商家申请调换新机器并赔偿损失。商家开始解释称干衣机是新机器、不存在质量问题，后又称是送错机器了。刘先生于2022年1月向吉林省消费者协会投诉。",
        "dispute_focus": "送货上门的干衣机内有绒毛，是否说明商家交付的不是全新商品；消费者能否要求更换新机并赔偿损失",
        "outcome": "吉林省消协调查后认为，刘先生与商家成立干衣机买卖合同，商家应当按合同约定履行义务，刘先生可以要求经营者更换新机器并承担瑕疵履行违约责任。最终商家同意为消费者更换新的干衣机，并赔偿10000元。",
        "compensation_range": "更换新干衣机并赔偿10000元",
        "legal_bases": [
            {"law": "中华人民共和国消费者权益保护法", "article": "第八条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第十六条"},
            {"law": "中华人民共和国民法典", "article": "第五百八十二条"},
        ],
        "consumer_tips": [
            "家电送货上门时一定要当场验货，及时反馈发现的问题",
            "发现疑似使用痕迹先拍照留存，不要急于使用",
            "保留购机发票与送货单据",
            "协商不成可向消协投诉",
        ],
        "evidence_list": ["购机发票", "送货单据", "机内绒毛照片/视频", "与商家沟通记录"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人以刘先生指代，商场名称未公开",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-070",
        "title": "新买按摩椅越修越响，消协调解退货退款",
        "source_type": "消协调解",
        "source_org": "江都区消费者协会",
        "source_url": "https://news.qq.com/rain/a/20260312A03RFO00",
        "published_at": "2026-03-12",
        "region": "江苏省扬州市江都区",
        "scenario_tags": ["appliance_digital", "product_defect"],
        "facts": "2025年6月，消费者沈先生花费8000元购买一台按摩椅，使用不足一个月即出现异响。售后上门维修后，异响反而加重。沈先生要求退货，商家以“已过退货期”为由坚称只修不退，双方产生争议，沈先生向消协投诉。",
        "dispute_focus": "使用不足一个月的高价按摩椅出现异响且维修后加重，商家能否以“已过退货期”为由只修不退；商品质量不符合约定时消费者能否要求退货退款",
        "outcome": "经江都区消协调解，商家最终同意退货退款。",
        "compensation_range": "退货并退还购机款8000元",
        "legal_bases": [
            {"law": "中华人民共和国消费者权益保护法", "article": "第二十四条"},
            {"law": "中华人民共和国民法典", "article": "第五百八十二条"},
            {"law": "中华人民共和国民法典", "article": "第六百一十七条"},
        ],
        "consumer_tips": [
            "选购高价按摩器材前考察品牌口碑与售后评价",
            "详细了解售后政策，明确维修、退换货具体条件",
            "出现质量问题先拍照录像留存，及时报修",
            "妥善保管发票及购买凭证",
        ],
        "evidence_list": ["购机发票", "异响录音/视频", "维修记录", "与商家沟通记录"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人以沈先生指代，商家名称未公开",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-071",
        "title": "美容院“特惠套餐不退不换”，调解认定条款无效退还11000元",
        "source_type": "人民调解",
        "source_org": "石龙镇人民调解委员会",
        "source_url": "https://www.163.com/dy/article/KNSP9REF05129QAF.html",
        "published_at": "2026-03-10",
        "region": "广东省东莞市",
        "scenario_tags": ["health_beauty", "format_contract", "prepaid"],
        "facts": "2025年5月22日，石龙黄洲某美容院周年庆典期间，顾客罗某购买4款特惠套餐卡，合计花费12640元。使用部分项目后，罗某认为效果不佳，要求退回剩余款项11107元。美容院以协议注明“特惠套餐不退不换”、需扣除员工提成为由，仅同意退回7408元，双方分歧较大，遂申请石龙镇人民调解委员会调解。",
        "dispute_focus": "美容院协议中“特惠套餐不退不换”条款是否有效；退费时已消费项目应按何种价格折算，商家能否扣除员工提成",
        "outcome": "调解员核查消费凭证及协议，明确争议焦点为“不退不换”条款效力及退费计算方式，向美容院释明该条款排除消费者主要权利、属无效条款，向罗某分析诉讼成本并建议折中处理。最终双方达成协议，美容院一次性退还11000元。",
        "compensation_range": "一次性退还11000元",
        "legal_bases": [
            {"law": "中华人民共和国消费者权益保护法", "article": "第二十六条"},
            {"law": "中华人民共和国民法典", "article": "第四百九十七条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第五十三条"},
        ],
        "consumer_tips": [
            "购买预付套餐前仔细阅读退费条款，“不退不换”类条款多属无效格式条款",
            "要求商家明确已消费项目的折算方式",
            "保留消费凭证与协议原件",
            "协商不成可申请人民调解或向消协投诉",
        ],
        "evidence_list": ["套餐卡购买凭证", "协议原件", "已消费项目记录", "调解协议书"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人以罗某指代，美容院名称未公开",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
]

# --- append cases (skip ids that already exist) ---
with io.open(f"{BASE}/cases.jsonl", encoding="utf-8") as f:
    existing = {json.loads(line)["id"] for line in f if line.strip()}

added = []
with io.open(f"{BASE}/cases.jsonl", "a", encoding="utf-8") as f:
    for c in NEW_CASES:
        if c["id"] in existing:
            print(f"skip (exists): {c['id']}")
            continue
        f.write(json.dumps(c, ensure_ascii=False) + "\n")
        added.append(c["id"])

# --- update case_categories.json ---
CAT_NAMES = {
    "home": "家装房产", "auto": "汽车出行", "food": "食品餐饮",
    "apparel": "服饰美妆", "other": "其他消费", "travel": "旅游出行",
    "education": "教育培训", "digital": "数码家电", "prepaid": "预付卡",
    "general": "通用维权规则",
}
CAT_PRIMARY = {
    "CASE-066": "auto", "CASE-067": "apparel", "CASE-068": "other",
    "CASE-069": "digital", "CASE-070": "digital", "CASE-071": "apparel",
}
with io.open(f"{BASE}/case_categories.json", encoding="utf-8") as f:
    cats = json.load(f)
for cid, key in CAT_PRIMARY.items():
    cats[cid] = {"key": key, "name": CAT_NAMES[key]}
with io.open(f"{BASE}/case_categories.json", "w", encoding="utf-8") as f:
    json.dump(cats, f, ensure_ascii=False, indent=2)
    f.write("\n")

print(f"cases appended: {len(added)}, categories updated: {len(CAT_PRIMARY)}")
print("new ids:", added)

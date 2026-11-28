from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 2200, 2140
BG = '#eef2f7'
canvas = Image.new('RGBA', (W, H), BG)
d = ImageDraw.Draw(canvas)

F_TITLE = r'C:\Windows\Fonts\msyhbd.ttc'
F_BOLD = r'C:\Windows\Fonts\msyhbd.ttc'
F_REG = r'C:\Windows\Fonts\msyh.ttc'
F_UI = r'C:\Windows\Fonts\segoeuib.ttf'

def font(path, size, index=0):
    return ImageFont.truetype(path, size, index=index)

title = font(F_TITLE, 66)
sub = font(F_REG, 28)
badge = font(F_UI, 30)
label = font(F_BOLD, 25)
label_en = font(F_UI, 22)
footer = font(F_REG, 21)

# accent bar
d.rectangle([0, 0, W, 8], fill='#1a73e8')

d.text((100, 54), 'Codeforces Mobile · Reforged', font=title, fill='#202124')
d.text((102, 148), '移动端重构  ·  题库 / 题面 / 榜单 / 提交 / 深色 / 桌面三栏', font=sub, fill='#5f6368')

# version badge
bx, by, bw, bh = 1870, 82, 230, 60
d.rounded_rectangle([bx, by, bx+bw, by+bh], radius=30, fill='#1a73e8')
tw = d.textlength('v3.3.1', font=badge)
d.text((bx + (bw-tw)/2, by + 10), 'v3.3.1', font=badge, fill='white')

def card(img_path, x, y, w, h):
    img = Image.open(img_path).convert('RGB')
    # shadow
    sh = Image.new('RGBA', (w+40, h+40), (0,0,0,0))
    sd = ImageDraw.Draw(sh)
    sd.rectangle([20, 24, w+20, h+24], fill=(15, 23, 42, 45))
    sh = sh.filter(ImageFilter.GaussianBlur(12))
    canvas.alpha_composite(sh, (x-20, y-12))
    # card
    d.rectangle([x, y, x+w, y+h], fill='white', outline='#dadce0', width=1)
    inner = img.resize((w-16, h-16), Image.LANCZOS)
    canvas.paste(inner, (x+8, y+8))

def center_text(text, f, x, y, w, fill):
    tw = d.textlength(text, font=f)
    d.text((x + (w-tw)/2, y), text, font=f, fill=fill)

# Row 1
phone_w, phone_h = 380, 822
gap = 36
x0 = (W - (4*phone_w + 3*gap)) // 2
y1 = 250
row1 = [
    ('shots/release-problemset.png', '题库  Problemset'),
    ('shots/release-problem.png', '题面  Problem'),
    ('shots/release-submit.png', '内联提交  Submit'),
    ('shots/release-standings.png', '榜单  Standings'),
]
for i, (path, lab) in enumerate(row1):
    x = x0 + i*(phone_w+gap)
    card(path, x, y1, phone_w, phone_h)
    center_text(lab, label, x, y1+phone_h+18, phone_w, '#202124')

# Row 2
y2 = 1160
desk_w, desk_h = 1200, 750
row2_w = 2*phone_w + desk_w + 2*40
x2 = (W - row2_w) // 2
card('shots/release-problem-dark.png', x2, y2, phone_w, phone_h)
center_text('深色题面  Dark', label, x2, y2+phone_h+18, phone_w, '#202124')
x_contest = x2 + phone_w + 40
card('shots/release-contest.png', x_contest, y2, phone_w, phone_h)
center_text('比赛题目  Contest', label, x_contest, y2+phone_h+18, phone_w, '#202124')
x_desk = x_contest + phone_w + 40
y_desk = y2 + (phone_h - desk_h)//2
card('shots/release-desktop.png', x_desk, y_desk, desk_w, desk_h)
center_text('桌面三栏  Desktop', label, x_desk, y2+phone_h+18, desk_w, '#202124')

# footer
fy = 2082
d.line([100, fy-18, 100, fy+40], fill='#1a73e8', width=4)
d.text((116, fy), 'github.com/idelzz/cf-mobile-reforged', font=footer, fill='#3c4043')
right = 'MIT License  ·  Codeforces Mobile · Reforged'
rw = d.textlength(right, font=footer)
d.text((W-100-rw, fy), right, font=footer, fill='#80868b')

out = 'preview/banner.png'
canvas.convert('RGB').save(out, 'PNG', optimize=True)
print(out, Image.open(out).size)

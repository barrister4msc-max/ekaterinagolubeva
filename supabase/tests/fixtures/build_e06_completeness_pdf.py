"""Build the E06 synthetic scanned fixture. Requires Pillow and reportlab."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

def build(path):
    pdf = canvas.Canvas(str(path), pagesize=(595, 842), invariant=1)
    font = ImageFont.truetype("DejaVuSans.ttf", 30)
    for page in range(1, 32):
        if page != 16:  # deliberately blank; page position still counts
            image = Image.new("RGB", (1190, 1684), "white")
            draw = ImageDraw.Draw(image)
            lines = [f"Учебный акт • лист {page} из 31", f"Контрольная метка KATI-E06-{page:02d}"]
            lines += {
                12: ["2.12.1. Сверка промежуточного итога."],
                13: ["2.12.2. Продолжение после контрольного обрыва."],
                28: ["Приложение 1. Таблица сумм, руб."],
                29: ["Приложение 2. Перечень учебных материалов."],
                30: ["Итог после сверки: 47 125 рублей."],
                31: ["Блок подписи", "Подписант: Учебный эксперт", "Конец акта: E06-END-31"],
            }.get(page, [f"Запись {page}. Синтетический материал для проверки полноты."])
            for i, line in enumerate(lines):
                draw.text((70, 90 + i * 80), line, font=font, fill="black")
            if page == 28:
                for i, (label, value) in enumerate([("Статья", "Сумма"), ("А", "40 000"), ("Б", "7 125")]):
                    y = 420 + i * 70
                    for x, width, cell in [(70, 350, label), (420, 250, value)]:
                        draw.rectangle((x, y, x + width, y + 70), outline="black")
                        draw.text((x + 15, y + 12), cell, font=font, fill="black")
            pdf.drawImage(ImageReader(image), 0, 0, 595, 842)
        pdf.showPage()
    pdf.save()

if __name__ == "__main__":
    build(Path(sys.argv[1]))
